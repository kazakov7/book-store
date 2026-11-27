import bcrypt from "bcryptjs";
import { memberStatus, memberType } from "../libs/enums/member.enum";
import { Member, MemberInput, MemberLoginInput, MemberUpdateInput } from "../libs/types/user.type";
import Errors, { HttpCode, Message } from "../libs/utils/errors";
import { invalidInput, objectId, password, record, text } from "../libs/utils/validation";
import userModel from "../schema/user.models";

class UserService {
  private async createMember(input: MemberInput, role: memberType): Promise<Member> {
    const data = record(input);
    const memberNick = text(data.memberNick, 40, 1);
    const memberPhone = text(data.memberPhone, 30, 5);
    const memberPassword = await bcrypt.hash(password(data.memberPassword), 12);
    const exists = await userModel.exists({ $or: [{ memberNick }, { memberPhone }] });
    if (exists) throw new Errors(HttpCode.BAD_REQUEST, Message.USED_NICK_PHONE_EMAIL);
    try {
      const member = await userModel.create({
        memberNick, memberPhone, memberPassword, memberType: role, memberStatus: memberStatus.ACTIVE,
        ...(typeof data.memberImage === "string" ? { memberImage: text(data.memberImage, 500) } : {}),
      });
      const result = member.toObject();
      delete (result as { memberPassword?: string }).memberPassword;
      return result as unknown as Member;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new Errors(HttpCode.BAD_REQUEST, Message.USED_NICK_PHONE_EMAIL);
      throw error;
    }
  }
  public Signup(input: MemberInput): Promise<Member> { return this.createMember(input, memberType.USER); }

  private async login(input: MemberLoginInput, adminOnly: boolean): Promise<Member> {
    const data = record(input);
    const memberNick = text(data.memberNick, 40, 1);
    if (typeof data.memberPassword !== "string" || !data.memberPassword || Buffer.byteLength(data.memberPassword) > 72) invalidInput();
    const member = await userModel.findOne({
      memberNick, memberStatus: memberStatus.ACTIVE,
      ...(adminOnly ? { memberType: memberType.ADMIN } : {}),
    }).select("+memberPassword").exec();
    if (!member || !(await bcrypt.compare(data.memberPassword, member.memberPassword))) {
      throw new Errors(HttpCode.UNAUTHORIZED, Message.NO_MEMBER_FOUND);
    }
    const result = member.toObject();
    delete (result as { memberPassword?: string }).memberPassword;
    return result as unknown as Member;
  }
  public Login(input: MemberLoginInput): Promise<Member> { return this.login(input, false); }
  public postLogin(input: MemberLoginInput): Promise<Member> { return this.login(input, true); }

  public async updateMember(member: Member, input: MemberUpdateInput): Promise<Member> {
    const data = record(input);
    const update: Record<string, string> = {};
    // Client operators and role/status fields must never reach MongoDB.
    for (const [field, max, min] of [
      ["memberNick", 40, 1], ["memberPhone", 30, 5], ["memberAddres", 500, 0],
      ["memberDesc", 1000, 0], ["memberImage", 500, 0],
    ] as const) {
      if (Object.hasOwn(data, field)) update[field] = text(data[field], max, min);
    }
    if (Object.hasOwn(data, "memberPassword") && data.memberPassword !== "") {
      update.memberPassword = await bcrypt.hash(password(data.memberPassword), 12);
    }
    if (!Object.keys(update).length) invalidInput();
    try {
      const result = await userModel.findOneAndUpdate(
        { _id: objectId(member._id), memberStatus: memberStatus.ACTIVE },
        { $set: update }, { returnDocument: "after", runValidators: true },
      ).exec();
      if (!result) throw new Errors(HttpCode.NOT_FOUND, Message.NO_MEMBER_FOUND);
      return result as unknown as Member;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new Errors(HttpCode.BAD_REQUEST, Message.USED_NICK_PHONE_EMAIL);
      throw error;
    }
  }

  public async postSignup(input: MemberInput): Promise<Member> {
    if (process.env.ADMIN_SIGNUP_ENABLED !== "true" || await userModel.exists({ memberType: memberType.ADMIN })) {
      throw new Errors(HttpCode.FORBIDDEN, Message.CREATED_FAILED);
    }
    return this.createMember(input, memberType.ADMIN);
  }
  public async getUsers(): Promise<Member[]> {
    return await userModel.find({ memberType: memberType.USER }).lean().exec() as unknown as Member[];
  }
  public async getUserInfo(id: string): Promise<Member> {
    const member = await userModel.findById(objectId(id)).lean().exec();
    if (!member) throw new Errors(HttpCode.NOT_FOUND, Message.NO_MEMBER_FOUND);
    return member as unknown as Member;
  }
  public async updateUser(id: string, status: string): Promise<Member> {
    if (!Object.values(memberStatus).includes(status as memberStatus)) invalidInput();
    const result = await userModel.findOneAndUpdate(
      { _id: objectId(id), memberType: memberType.USER }, { $set: { memberStatus: status } },
      { returnDocument: "after", runValidators: true },
    ).exec();
    if (!result) throw new Errors(HttpCode.NOT_FOUND, Message.NO_MEMBER_FOUND);
    return result as unknown as Member;
  }
}
export default UserService;

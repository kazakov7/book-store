import jwt, { JwtPayload } from "jsonwebtoken";
import { Member } from "../libs/types/user.type";
import { AUTH_TIMER } from "../libs/utils/config";
import Errors, { HttpCode, Message } from "../libs/utils/errors";
import { memberStatus } from "../libs/enums/member.enum";
import userModel from "../schema/user.models";
import { objectId } from "../libs/utils/validation";

class AuthService {
  public async createToken(member: Member): Promise<string> {
    return jwt.sign({}, process.env.JWT_SECRET as string, {
      subject: String(member._id), expiresIn: AUTH_TIMER * 60 * 60, algorithm: "HS256",
    });
  }
  public async checkAuth(token: string): Promise<Member> {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET as string, { algorithms: ["HS256"] }) as JwtPayload;
      // Existing cookies remain valid, but permissions always come from the database.
      const id = objectId(payload.sub ?? payload._id);
      const member = await userModel.findOne({ _id: id, memberStatus: memberStatus.ACTIVE }).lean().exec();
      if (!member) throw new Error("Inactive account");
      return member as unknown as Member;
    } catch {
      throw new Errors(HttpCode.UNAUTHORIZED, Message.NOT_AUTHENTICATED);
    }
  }
}
export default AuthService;

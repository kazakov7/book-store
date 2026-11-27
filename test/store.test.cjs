const { before, after, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const mongoose = require('mongoose');
const session = require('express-session');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { createApp } = require('../dist/app');
const members = require('../dist/schema/user.models').default;
const books = require('../dist/schema/product.models').default;
const orders = require('../dist/schema/order.model').default;
const lines = require('../dist/schema/order.item.model').default;
const ratings = require('../dist/schema/rating.model').default;

let database, app, store;
before(async () => {
  process.env.SECRET = 'test-session-secret';
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  process.env.ADMIN_SIGNUP_ENABLED = 'false';
  database = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(database.getUri());
  await Promise.all([members.init(), books.init(), orders.init(), lines.init(), ratings.init()]);
  store = new session.MemoryStore();
  app = createApp(store);
}, { timeout: 180000 });
after(async () => {
  store?.clear();
  await mongoose.disconnect();
  await database?.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.models).map(model => model.deleteMany({})));
});

async function user(name = randomUUID()) {
  const member = await members.create({ memberNick: name, memberPhone: randomUUID(), memberPassword: await bcrypt.hash('password123', 4) });
  const login = await request(app).post('/user/login').send({ memberNick: name, memberPassword: 'password123' }).expect(200);
  return { member, cookie: login.headers['set-cookie'].find(value => value.startsWith('accesToken=')).split(';')[0] };
}
function book(overrides = {}) {
  return books.create({ title: 'Sample book', author: 'Author', isbn: '9781234567897', category: 'FICTION', publishedYear: 2025, language: 'ENGLISH', price: 12.5, stock: 5, pages: 100, images: ['uploads/books/test.png'], ...overrides });
}
function checkout(product, quantity = 1, requestId = randomUUID()) {
  return { requestId, deliveryAddress: 'Test address', phoneNumber: '123456789', items: [{ productId: String(product._id), itemQuantity: quantity, itemPrice: 0.01 }], paymentStatus: 'PAID' };
}
function create(cookie, data) { return request(app).post('/user/order/create').set('Cookie', cookie).send(data); }

test('profile accepts only editable fields and ignores nested MongoDB operators', async () => {
  const { member, cookie } = await user();
  await request(app).post('/user/update').set('Cookie', cookie).send({ $set: { memberType: 'ADMIN', memberStatus: 'DELETE' } }).expect(400);
  const response = await request(app).post('/user/update').set('Cookie', cookie).send({ memberDesc: 'Updated', memberType: 'ADMIN', $set: { memberType: 'ADMIN' } }).expect(200);
  assert.equal(response.body.memberType, 'USER');
  assert.equal(response.body.memberPassword, undefined);
  const saved = await members.findById(member._id).lean();
  assert.equal(saved.memberStatus, 'ACTIVE');
  assert.equal(saved.memberDesc, 'Updated');
});

test('HttpOnly login restores identity and immediately rejects a blocked account', async () => {
  const { member, cookie } = await user();
  const login = await request(app).post('/user/login').send({ memberNick: member.memberNick, memberPassword: 'password123' }).expect(200);
  const header = login.headers['set-cookie'].find(value => value.startsWith('accesToken='));
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  assert.equal(login.body.accesToken, undefined);
  assert.equal(login.body.member.memberPassword, undefined);
  const token = decodeURIComponent(cookie.slice('accesToken='.length));
  assert.equal(jwt.decode(token).memberNick, undefined);
  await request(app).get('/user/me').set('Cookie', cookie).expect(200);
  await members.updateOne({ _id: member._id }, { $set: { memberStatus: 'BLOCK' } });
  await request(app).get('/user/me').set('Cookie', cookie).expect(401);
  await request(app).post('/user/logout').set('Cookie', cookie).expect(200);
});

test('invalid credentials and operator login inputs do not authenticate', async () => {
  await user('reader');
  await request(app).post('/user/login').send({ memberNick: 'reader', memberPassword: 'wrong' }).expect(401);
  await request(app).post('/user/login').send({ memberNick: { $ne: null }, memberPassword: 'password123' }).expect(400);
});

test('unauthenticated profile uploads never write a file', async () => {
  const before = fs.existsSync('uploads/members') ? fs.readdirSync('uploads/members').sort() : [];
  await request(app).post('/user/update').attach('memberImage', Buffer.from('test'), { filename: 'image.png', contentType: 'image/png' }).expect(401);
  const after = fs.existsSync('uploads/members') ? fs.readdirSync('uploads/members').sort() : [];
  assert.deepEqual(after, before);
});

test('CORS only allows configured origins and admin signup is disabled by default', async () => {
  await request(app).get('/health').set('Origin', 'https://untrusted.example').expect(403);
  const response = await request(app).get('/health').set('Origin', 'http://localhost:5173').expect(200);
  assert.equal(response.headers['access-control-allow-origin'], 'http://localhost:5173');
  await request(app).post('/admin/signup').expect(403);
});

test('admin sessions recheck role and account status in the database', async () => {
  const { member } = await user('admin-reader');
  await members.updateOne({ _id: member._id }, { $set: { memberType: 'ADMIN' } });
  const agent = request.agent(app);
  await agent.post('/admin/login').send({ memberNick: 'admin-reader', memberPassword: 'password123' }).expect(303);
  await agent.get('/admin/home').expect(200);
  await members.updateOne({ _id: member._id }, { $set: { memberStatus: 'BLOCK' } });
  await agent.get('/admin/home').expect(302).expect('Location', '/admin/');
});

test('demo orders remain unpaid and use server prices', async () => {
  const { cookie } = await user(), product = await book();
  const response = await create(cookie, checkout(product, 2)).expect(201);
  assert.equal(response.body.result.paymentStatus, 'PENDING');
  assert.equal(response.body.result.orderTotal, 30);
  assert.equal((await lines.findOne()).itemPrice, 12.5);
  assert.equal((await books.findById(product._id)).stock, 3);
});

test('duplicate product lines are combined before reserving stock', async () => {
  const { cookie } = await user(), product = await book();
  const data = checkout(product, 4);
  data.items.push({ productId: String(product._id), itemQuantity: 4 });
  await create(cookie, data).expect(400);
  assert.equal(await orders.countDocuments(), 0);
  assert.equal((await books.findById(product._id)).stock, 5);
});

test('invalid quantities are rejected without side effects', async () => {
  const { cookie } = await user(), product = await book();
  for (const quantity of [0, -1, 0.5, '2', null]) await create(cookie, checkout(product, quantity)).expect(400);
  assert.equal(await orders.countDocuments(), 0);
  assert.equal((await books.findById(product._id)).stock, 5);
});

test('concurrent checkouts cannot oversell the last copies', async () => {
  const { cookie } = await user(), product = await book();
  const responses = await Promise.all([create(cookie, checkout(product, 4)), create(cookie, checkout(product, 4))]);
  assert.deepEqual(responses.map(response => response.status).sort(), [201, 400]);
  assert.equal(await orders.countDocuments(), 1);
  const saved = await books.findById(product._id);
  assert.equal(saved.stock, 1);
  assert.equal(saved.soldCount, 4);
});

test('an item-write failure rolls back order and stock changes', async () => {
  const { cookie } = await user(), product = await book();
  const original = lines.insertMany;
  lines.insertMany = async () => { throw new Error('Simulated write failure'); };
  try { await create(cookie, checkout(product, 2)).expect(500); }
  finally { lines.insertMany = original; }
  assert.equal(await orders.countDocuments(), 0);
  assert.equal(await lines.countDocuments(), 0);
  const saved = await books.findById(product._id);
  assert.equal(saved.stock, 5);
  assert.equal(saved.soldCount, 0);
});

test('simultaneous retries create one order and reject changed payloads', async () => {
  const { cookie } = await user(), product = await book(), data = checkout(product, 2);
  const responses = await Promise.all([create(cookie, data), create(cookie, data)]);
  assert.deepEqual(responses.map(response => response.status), [201, 201]);
  assert.equal(responses[0].body.result._id, responses[1].body.result._id);
  assert.equal(await orders.countDocuments(), 1);
  assert.equal((await books.findById(product._id)).stock, 3);
  await create(cookie, { ...data, phoneNumber: '987654321' }).expect(400);
});

test('customers can only cancel their own pending order and stock is restored once', async () => {
  const { cookie } = await user(), product = await book();
  const created = await create(cookie, checkout(product, 5)).expect(201);
  const orderId = created.body.result._id;
  await request(app).post('/user/order/update').set('Cookie', cookie).send({ orderId, orderStatus: 'DELIVERED' }).expect(400);
  const stranger = await user();
  await request(app).post('/user/order/update').set('Cookie', stranger.cookie).send({ orderId, orderStatus: 'CANCELLED' }).expect(404);
  for (let index = 0; index < 2; index++) await request(app).post('/user/order/update').set('Cookie', cookie).send({ orderId, orderStatus: 'CANCELLED' }).expect(200);
  const saved = await books.findById(product._id);
  assert.equal(saved.stock, 5);
  assert.equal(saved.soldCount, 0);
  assert.equal(saved.status, 'ACTIVE');
});

test('unauthorized or mismatched ratings do not change rating data', async () => {
  const owner = await user(), stranger = await user(), product = await book();
  const created = await create(owner.cookie, checkout(product)).expect(201);
  const line = await lines.findOne();
  const data = { rating: 5, orderid: created.body.result._id, orderItemId: String(line._id) };
  await request(app).post(`/user/book/${product._id}/rating`).set('Cookie', stranger.cookie).send(data).expect(403);
  await request(app).post(`/user/book/${product._id}/rating`).set('Cookie', owner.cookie).send({ ...data, orderItemId: String(new mongoose.Types.ObjectId()) }).expect(403);
  assert.equal(await ratings.countDocuments(), 0);
  assert.equal((await books.findById(product._id)).averageRating, 0);
});

test('buyers can rate sold-out books and invalid updates cannot exceed five stars', async () => {
  const { cookie } = await user(), product = await book();
  const created = await create(cookie, checkout(product, 5)).expect(201), line = await lines.findOne();
  const data = { rating: 5, orderid: created.body.result._id, orderItemId: String(line._id) };
  const url = `/user/book/${product._id}/rating`;
  await request(app).post(url).set('Cookie', cookie).send(data).expect(200);
  await request(app).post(url).set('Cookie', cookie).send({ ...data, rating: 6 }).expect(400);
  assert.equal((await ratings.findOne()).rating, 5);
  assert.equal((await books.findById(product._id)).averageRating, 5);
  await request(app).get(`/user/book/${product._id}`).expect(200);
});

test('cancelled orders cannot be used to submit ratings', async () => {
  const { cookie } = await user(), product = await book();
  const created = await create(cookie, checkout(product)).expect(201), line = await lines.findOne();
  await request(app).post('/user/order/update').set('Cookie', cookie).send({ orderId: created.body.result._id, orderStatus: 'CANCELLED' }).expect(200);
  await request(app).post(`/user/book/${product._id}/rating`).set('Cookie', cookie)
    .send({ rating: 5, orderid: created.body.result._id, orderItemId: String(line._id) }).expect(403);
  assert.equal(await ratings.countDocuments(), 0);
});

test('catalog pagination returns real totals and treats search text literally', async () => {
  for (let index = 0; index < 5; index++) await book({ title: index === 0 ? 'Literal [.*] title' : `Book ${index}`, isbn: `978123456789${index}` });
  const result = await request(app).get('/user/product/all').query({ page: 3, limit: 2, pagination: true }).expect(200);
  assert.equal(result.body.total, 5);
  assert.equal(result.body.items.length, 1);
  const literal = await request(app).get('/user/product/all').query({ search: '[.*]', pagination: true }).expect(200);
  assert.equal(literal.body.total, 1);
  await request(app).get('/user/product/all').query({ limit: 1000000 }).expect(400);
});

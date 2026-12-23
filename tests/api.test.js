const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

// These tests erase every collection. They must never see the database in .env,
// so the settings are fixed here, before src/app loads dotenv.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-that-is-long-enough-1234567890';
process.env.CORS_ORIGIN = 'http://localhost:3000';
process.env.AUTH_RATE_LIMIT_MAX = '100';
process.env.MONGODB_URI = 'mongodb://set-in-before-hook.invalid/test';

const app = require('../src/app');
const connectDB = require('../src/config/db');
const User = require('../src/models/User');
const Note = require('../src/models/Note');
const Post = require('../src/models/Post');

let memoryServer;
let server;
let baseUrl;
let userToken;
let adminToken;
let normalUserId;
let adminUserId;
let noteId;

const request = async (path, method = 'GET', payload = null, token = null) => {
  const headers = { 'Content-Type': 'application/json' };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: payload ? JSON.stringify(payload) : undefined,
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : {};

  return {
    status: response.status,
    body,
  };
};

test.before(async () => {
  if (process.env.TEST_MONGODB_URI) {
    const databaseName = new URL(process.env.TEST_MONGODB_URI).pathname.slice(1);
    assert.match(databaseName, /test/, 'TEST_MONGODB_URI must name a database containing "test".');
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
  } else {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    process.env.MONGODB_URI = memoryServer.getUri('secure_notes_test');
  }

  await connectDB();
  await connectDB.ensureIndexes();
  await Promise.all([
    User.deleteMany({}),
    Note.deleteMany({}),
    Post.deleteMany({}),
  ]);

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();
});

test('register normal user and reject admin assignment during registration', async () => {
  const registerResponse = await request('/api/auth/register', 'POST', {
    name: 'Alice User',
    email: 'alice@example.com',
    password: 'password123',
    interests: ['reading', 'chess'],
    role: 'admin',
  });

  assert.equal(registerResponse.status, 403);
  assert.match(registerResponse.body.message, /admin role/i);

  const response = await request('/api/auth/register', 'POST', {
    name: 'Alice User',
    email: 'alice@example.com',
    password: 'password123',
    interests: ['reading', 'chess'],
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.user.role, 'user');
  assert.equal(response.body.user.password, undefined);
  normalUserId = response.body.user._id;
  userToken = response.body.token;
});

test('login with valid credentials', async () => {
  const response = await request('/api/auth/login', 'POST', {
    email: 'alice@example.com',
    password: 'password123',
  });

  assert.equal(response.status, 200);
  assert.ok(response.body.token);
  assert.equal(response.body.user.email, 'alice@example.com');
  userToken = response.body.token;
});

test('user can create and retrieve notes with pagination', async () => {
  const createResponse = await request('/api/notes', 'POST', {
    title: 'First note',
    content: 'This is the first note content.',
  }, userToken);

  assert.equal(createResponse.status, 201);
  noteId = createResponse.body.note._id;

  const listResponse = await request('/api/notes?page=1&limit=1', 'GET', null, userToken);
  assert.equal(listResponse.status, 200);
  assert.equal(listResponse.body.page, 1);
  assert.equal(listResponse.body.limit, 1);
  assert.ok(Array.isArray(listResponse.body.data));

  const getResponse = await request(`/api/notes/${noteId}`, 'GET', null, userToken);
  assert.equal(getResponse.status, 200);
  assert.equal(getResponse.body.note.title, 'First note');
});

test('user cannot modify another user\'s note', async () => {
  const secondUserResponse = await request('/api/auth/register', 'POST', {
    name: 'Bob User',
    email: 'bob@example.com',
    password: 'password456',
    interests: ['coding'],
  });

  assert.equal(secondUserResponse.status, 201);

  const updateResponse = await request(`/api/notes/${noteId}`, 'PUT', {
    title: 'Hacked Title',
    content: 'Should fail',
  }, secondUserResponse.body.token);

  assert.equal(updateResponse.status, 404);
});

test('admin can manage users and notes', async () => {
  const adminUser = await User.create({
    name: 'Admin User',
    email: 'admin@example.com',
    password: 'admin1234',
    role: 'admin',
    interests: ['coding', 'reading'],
  });

  adminUserId = adminUser._id.toString();
  const adminLogin = await request('/api/auth/login', 'POST', {
    email: 'admin@example.com',
    password: 'admin1234',
  });

  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.body.token;

  const createUserResponse = await request('/api/admin/users', 'POST', {
    name: 'Charlie User',
    email: 'charlie@example.com',
    password: 'charlie123',
    role: 'user',
    interests: ['chess', 'coding'],
  }, adminToken);

  assert.equal(createUserResponse.status, 201);

  const usersResponse = await request('/api/admin/users?page=1&limit=2', 'GET', null, adminToken);
  assert.equal(usersResponse.status, 200);
  assert.equal(usersResponse.body.page, 1);
  assert.ok(Array.isArray(usersResponse.body.data));

  const allNotesResponse = await request('/api/admin/notes?page=1&limit=10', 'GET', null, adminToken);
  assert.equal(allNotesResponse.status, 200);
  assert.ok(Array.isArray(allNotesResponse.body.data));
});

test('normal user cannot access admin endpoints', async () => {
  const response = await request('/api/admin/users', 'GET', null, userToken);
  assert.equal(response.status, 403);
});

test('group users by interests and posts lookup work', async () => {
  const groupResponse = await request('/api/admin/users/group-by-interests?page=1&limit=10', 'GET', null, adminToken);
  assert.equal(groupResponse.status, 200);
  assert.ok(Array.isArray(groupResponse.body.data));

  await Post.create({
    title: 'Public post',
    content: 'This post belongs to Alice.',
    userId: normalUserId,
  });

  const postsResponse = await request(`/api/users/${normalUserId}/posts?page=1&limit=10`, 'GET', null, userToken);
  assert.equal(postsResponse.status, 200);
  assert.ok(Array.isArray(postsResponse.body.posts));
  assert.ok(postsResponse.body.user);
});

test('duplicate emails and invalid credentials return the correct errors', async () => {
  const duplicateResponse = await request('/api/auth/register', 'POST', {
    name: 'Alice Duplicate',
    email: 'alice@example.com',
    password: 'duplicatepass',
  });

  assert.equal(duplicateResponse.status, 409);

  const invalidLogin = await request('/api/auth/login', 'POST', {
    email: 'alice@example.com',
    password: 'wrongpassword',
  });

  assert.equal(invalidLogin.status, 401);
});

test('missing and malformed bodies return 400, not 500', async () => {
  const empty = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST' });
  assert.equal(empty.status, 400);

  const malformed = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":',
  });
  assert.equal(malformed.status, 400);

  const tooLong = await request('/api/notes', 'POST', { title: 'Long', content: 'x'.repeat(50001) }, userToken);
  assert.equal(tooLong.status, 400);
});

test('unknown origins are refused with 403', async () => {
  const response = await fetch(`${baseUrl}/health`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(response.status, 403);
});

test('a user cannot read another user\'s profile through the posts route', async () => {
  const other = await request(`/api/users/${adminUserId}/posts`, 'GET', null, userToken);
  assert.equal(other.status, 403);

  const asAdmin = await request(`/api/users/${normalUserId}/posts`, 'GET', null, adminToken);
  assert.equal(asAdmin.status, 200);
});

test('an admin cannot delete or demote their own account', async () => {
  const removed = await request(`/api/admin/users/${adminUserId}`, 'DELETE', null, adminToken);
  assert.equal(removed.status, 400);
  const demoted = await request(`/api/admin/users/${adminUserId}`, 'PUT', { role: 'user' }, adminToken);
  assert.equal(demoted.status, 400);
});

test('the database itself enforces unique emails', async () => {
  const indexes = await User.collection.indexes();
  assert.ok(indexes.some((index) => index.key.email === 1 && index.unique));
});

test('changing a password invalidates tokens issued earlier', async () => {
  await new Promise((resolve) => { setTimeout(resolve, 1100); });
  const update = await request(`/api/admin/users/${normalUserId}`, 'PUT', { password: 'new-password-1' }, adminToken);
  assert.equal(update.status, 200);
  assert.equal((await request('/api/auth/me', 'GET', null, userToken)).status, 401);

  const login = await request('/api/auth/login', 'POST', { email: 'alice@example.com', password: 'new-password-1' });
  assert.equal(login.status, 200);
  assert.equal((await request('/api/auth/me', 'GET', null, login.body.token)).status, 200);
});

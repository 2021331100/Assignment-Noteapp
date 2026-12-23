const mongoose = require('mongoose');
const User = require('../models/User');
const Note = require('../models/Note');
const Post = require('../models/Post');

const connectDB = async () => {
  mongoose.set('strictQuery', true);

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is required. Refusing to start without a persistent database.');
  }

  await mongoose.connect(uri, {
    autoIndex: process.env.NODE_ENV !== 'production',
    serverSelectionTimeoutMS: 10000,
  });

  console.log(JSON.stringify({ level: 'info', event: 'database_connected' }));
};

// autoIndex is off in production, so indexes (including the unique email index)
// have to be built explicitly. A failure, for example because duplicate emails
// already exist, is logged loudly but does not take a running service down.
const ensureIndexes = async () => {
  for (const model of [User, Note, Post]) {
    try {
      await model.createIndexes();
    } catch (error) {
      console.error(JSON.stringify({
        level: 'error', event: 'index_build_failed', model: model.modelName, message: error.message,
      }));
    }
  }
};

module.exports = connectDB;
module.exports.ensureIndexes = ensureIndexes;

const User = require('../models/User');

// Creates the initial admin only when explicit credentials are supplied
// through private environment variables. Never ship default credentials.
const createDefaultAdmin = async () => {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (!adminEmail && !adminPassword) {
    console.log('Admin bootstrap skipped: ADMIN_EMAIL and ADMIN_PASSWORD are not configured.');
    return null;
  }

  if (!adminEmail || !adminPassword) {
    throw new Error('Both ADMIN_EMAIL and ADMIN_PASSWORD must be configured for admin bootstrap.');
  }

  if (adminPassword.length < 16) {
    throw new Error('ADMIN_PASSWORD must be at least 16 characters long.');
  }

  const existingUser = await User.findOne({ email: adminEmail });

  if (existingUser) {
    if (existingUser.role !== 'admin') {
      throw new Error('ADMIN_EMAIL belongs to an existing non-admin user. Refusing to promote that account.');
    }

    console.log('Configured admin account already exists.');
    return existingUser;
  }

  const admin = await User.create({
    name: process.env.ADMIN_NAME || 'Admin User',
    email: adminEmail,
    password: adminPassword,
    role: 'admin',
    interests: ['coding', 'security'],
  });

  console.log('Initial admin account created.');
  return admin;
};

module.exports = createDefaultAdmin;

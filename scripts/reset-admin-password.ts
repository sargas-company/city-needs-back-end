import 'dotenv/config';
import * as admin from 'firebase-admin';

async function main() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) {
    console.error('Firebase credentials missing in .env');
    process.exit(1);
  }

  const app = admin.initializeApp({
    credential: admin.credential.cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });

  const email = 'support@cityneeds.ca';
  const targetPassword = 'hex_4C#BV_w5NpHr';

  try {
    const user = await app.auth().getUserByEmail(email);
    console.log(`Found user ${email} (UID: ${user.uid}). Updating password...`);
    await app.auth().updateUser(user.uid, {
      password: targetPassword,
    });
    console.log(`✅ Password for ${email} successfully updated to "${targetPassword}" in Firebase!`);
  } catch (error: any) {
    if (error.code === 'auth/user-not-found') {
      console.log(`User ${email} not found in Firebase. Creating user...`);
      const newUser = await app.auth().createUser({
        email,
        password: targetPassword,
        emailVerified: true,
      });
      console.log(`✅ Created user ${email} (UID: ${newUser.uid}) with password "${targetPassword}" in Firebase!`);
    } else {
      console.error('Error updating Firebase user:', error);
    }
  }
}

main().catch(console.error);

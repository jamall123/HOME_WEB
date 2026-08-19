import admin from 'firebase-admin';
import fs from 'fs';

const serviceAccount = JSON.parse(fs.readFileSync('./serviceAccountKey.json', 'utf8'));
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });

async function run() {
  const db = admin.firestore();
  
  const snap = await db.collection('courses_credentials').doc('jmal6068').get();
  console.log("courses_credentials:", snap.data());

  const usersSnap = await db.collection('users').where('legacyCredentialId', '==', 'jmal6068').get();
  usersSnap.forEach(doc => {
      console.log("users doc:", doc.id, doc.data());
  });
  
  // also get auth user
  try {
      const userRecord = await admin.auth().getUserByEmail('jmal6068@jhome.sd').catch(() => null);
      if (userRecord) console.log("auth user claims:", userRecord.customClaims);
      else {
          const uidSnap = await db.collection('users').where('legacyCredentialId', '==', 'jmal6068').get();
          if (!uidSnap.empty) {
              const uid = uidSnap.docs[0].id;
              const u = await admin.auth().getUser(uid);
              console.log("auth user claims by uid:", u.customClaims);
          }
      }
  } catch (e) {
      console.log(e);
  }
}
run().then(() => process.exit(0)).catch(e => console.error(e));

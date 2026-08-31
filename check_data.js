const admin = require('./functions/node_modules/firebase-admin');

// Initialize with Application Default Credentials (if available) or rely on firebase-tools auth context
try {
  admin.initializeApp({
    projectId: 'jhomeweb-9ee56'
  });
} catch (e) {
  console.log("Failed to initialize admin SDK", e);
  process.exit(1);
}

const db = admin.firestore();
const auth = admin.auth();

async function checkData() {
  console.log("Starting Production Data Check...");
  let reviewRequired = false;

  const testKeywords = ['test', 'mock', 'fake', 'seed', 'emulator', 'student1', 'admin1', 'puppeteer', 'dummy'];
  const containsTestWord = (str) => {
      if (!str) return false;
      const lower = str.toLowerCase();
      return testKeywords.some(kw => lower.includes(kw));
  };

  try {
    // Check Auth Users
    console.log("Checking Auth Users...");
    let users = await auth.listUsers(1000);
    let testUsers = [];
    users.users.forEach(u => {
        if (containsTestWord(u.email) || containsTestWord(u.displayName) || containsTestWord(u.uid)) {
            testUsers.push(u.email || u.uid);
        }
    });
    if (testUsers.length > 0) {
        console.log("⚠️ Found Test Users in Auth:", testUsers);
        reviewRequired = true;
    } else {
        console.log("✅ No test users found in Auth.");
    }

    // Check Courses
    console.log("Checking Courses...");
    let courses = await db.collection('courses').get();
    let testCourses = [];
    courses.forEach(doc => {
        const data = doc.data();
        if (containsTestWord(doc.id) || containsTestWord(data.title) || containsTestWord(data.description)) {
            testCourses.push(doc.id + " (" + data.title + ")");
        }
    });
    if (testCourses.length > 0) {
        console.log("⚠️ Found Test Courses:", testCourses);
        reviewRequired = true;
    } else {
        console.log("✅ No test courses found.");
    }

    // Check Enrollments
    console.log("Checking Enrollments...");
    let enrollments = await db.collection('enrollments').get();
    let testEnrollments = [];
    enrollments.forEach(doc => {
        if (containsTestWord(doc.id)) {
            testEnrollments.push(doc.id);
        }
    });
    if (testEnrollments.length > 0) {
        console.log("⚠️ Found Test Enrollments:", testEnrollments);
        reviewRequired = true;
    } else {
        console.log("✅ No test enrollments found.");
    }

    // Check Users collection
    console.log("Checking Firestore Users...");
    let fsUsers = await db.collection('users').get();
    let testFsUsers = [];
    fsUsers.forEach(doc => {
        const data = doc.data();
        if (containsTestWord(doc.id) || containsTestWord(data.email) || containsTestWord(data.name)) {
            testFsUsers.push(doc.id + " (" + data.email + ")");
        }
    });
    if (testFsUsers.length > 0) {
        console.log("⚠️ Found Test Firestore Users:", testFsUsers);
        reviewRequired = true;
    } else {
        console.log("✅ No test users found in Firestore.");
    }

    if (reviewRequired) {
        console.log("\n🔴 DATA REVIEW REQUIRED");
    } else {
        console.log("\n🟢 DATA CLEAN");
    }

  } catch (err) {
      console.error("Error accessing production data:", err.message);
  }
}

checkData();

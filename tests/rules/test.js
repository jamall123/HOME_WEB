const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');
const mocha = require('mocha');

let testEnv;

before(async () => {
  // Initialize testing environment with local rules
  testEnv = await initializeTestEnvironment({
    projectId: "jhomeweb-9ee56",
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8'),
      host: "127.0.0.1",
      port: 8080
    },
    storage: {
      rules: fs.readFileSync(path.resolve(__dirname, '../../storage.rules'), 'utf8'),
      host: "127.0.0.1",
      port: 9199
    }
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.clearStorage();
});

after(async () => {
  await testEnv.cleanup();
});

// 2. Firestore Security Tests
describe('Firestore Rules', () => {

  describe('Anonymous User', () => {
    let db;
    beforeEach(() => {
      db = testEnv.unauthenticatedContext().firestore();
    });

    it('DENIED: read private user data', async () => {
      await assertFails(db.collection('users').doc('some_user').get());
    });

    it('DENIED: update user profile', async () => {
      await assertFails(db.collection('users').doc('some_user').update({ bio: 'hacked' }));
    });

    it('DENIED: update enrollment', async () => {
      await assertFails(db.collection('enrollments').doc('enroll_123').update({ status: 'approved' }));
    });

    it('DENIED: change role', async () => {
      await assertFails(db.collection('users').doc('some_user').update({ role: 'ADMIN' }));
    });
  });

  describe('Student User', () => {
    let studentCtx, db;
    beforeEach(() => {
      studentCtx = testEnv.authenticatedContext('student_123', { email: 'student@test.com', role: 'student' });
      db = studentCtx.firestore();
    });

    it('DENIED: read another user', async () => {
      await assertFails(db.collection('users').doc('another_student').get());
    });

    it('DENIED: update another user', async () => {
      await assertFails(db.collection('users').doc('another_student').update({ name: 'Hacked' }));
    });

    it('DENIED: escalate self to Admin', async () => {
      await assertFails(db.collection('users').doc('student_123').update({ role: 'admin' }));
      await assertFails(db.collection('users').doc('student_123').update({ role: 'ADMIN' }));
    });

    it('DENIED: update enrollment status', async () => {
      await assertFails(db.collection('enrollments').doc('student_123_course1').update({ status: 'approved' }));
    });
  });

  describe('Instructor User', () => {
    let instCtx, db;
    beforeEach(() => {
      instCtx = testEnv.authenticatedContext('instructor_1', { email: 'inst@test.com', role: 'instructor' });
      db = instCtx.firestore();
    });

    it('ALLOWED: manage own course (assuming instructor logic allows)', async () => {
      // isInstructor check relies on course document data, so we must set it up as admin first
      await testEnv.withSecurityRulesDisabled(async (adminDb) => {
        await adminDb.collection('courses').doc('course_1').set({ instructorId: 'instructor_1' });
      });
      await assertSucceeds(db.collection('courses').doc('course_1').update({ title: 'New Title' }));
    });

    it('DENIED: manage another instructor course', async () => {
      await testEnv.withSecurityRulesDisabled(async (adminDb) => {
        await adminDb.collection('courses').doc('course_2').set({ instructorId: 'instructor_2' });
      });
      await assertFails(db.collection('courses').doc('course_2').update({ title: 'Hacked' }));
    });

    it('DENIED: Admin operations', async () => {
      await assertFails(db.collection('users').doc('other').delete());
    });
  });

  describe('Admin User', () => {
    let adminCtx, db;
    beforeEach(() => {
      adminCtx = testEnv.authenticatedContext('admin_user', { email: 'admin@test.com', role: 'admin' });
      db = adminCtx.firestore();
    });

    it('ALLOWED: create user', async () => {
      await assertSucceeds(db.collection('users').doc('new_user').set({ name: 'test' }));
    });

    it('ALLOWED: read any user', async () => {
      await assertSucceeds(db.collection('users').doc('any_user').get());
    });

    it('ALLOWED: manage content', async () => {
      await assertSucceeds(db.collection('courses').doc('some_course').set({ title: 'Hello' }));
    });
  });
});

// 3. Storage Security Tests
describe('Storage Rules', () => {
  describe('Receipts', () => {
    it('DENIED: Anonymous upload receipt', async () => {
      const storage = testEnv.unauthenticatedContext().storage();
      await assertFails(storage.ref('receipts/anon_123.jpg').put(Buffer.from('test')));
    });

    it('ALLOWED: Student upload own receipt', async () => {
      const storage = testEnv.authenticatedContext('student_123').storage();
      // Must include contentType image or pdf and size < 5MB
      await assertSucceeds(storage.ref('receipts/student_123_course1.jpg').put(Buffer.from('fake image'), { contentType: 'image/jpeg' }));
    });

    it('DENIED: Student upload unsupported MIME', async () => {
      const storage = testEnv.authenticatedContext('student_123').storage();
      await assertFails(storage.ref('receipts/student_123_course1.exe').put(Buffer.from('fake exe'), { contentType: 'application/x-msdownload' }));
    });

    it('DENIED: Student overwrite existing receipt', async () => {
      // First, create the receipt as admin
      await testEnv.withSecurityRulesDisabled(async (adminCtx) => {
        await adminCtx.storage().ref('receipts/student_123_course1.jpg').put(Buffer.from('old image'), { contentType: 'image/jpeg' });
      });
      // Now student tries to overwrite
      const storage = testEnv.authenticatedContext('student_123').storage();
      await assertFails(storage.ref('receipts/student_123_course1.jpg').put(Buffer.from('new image'), { contentType: 'image/jpeg' }));
    });

    it('DENIED: Student delete another user receipt', async () => {
      const storage = testEnv.authenticatedContext('student_123').storage();
      await assertFails(storage.ref('receipts/other_course.jpg').delete());
    });

    it('DENIED: Student read another user receipt', async () => {
      const storage = testEnv.authenticatedContext('student_123').storage();
      await assertFails(storage.ref('receipts/other_course.jpg').getDownloadURL());
    });
    
    it('ALLOWED: Admin read receipt', async () => {
      const storage = testEnv.authenticatedContext('admin_123', { role: 'admin' }).storage();
      await assertSucceeds(storage.ref('receipts/student_123_course1.jpg').getDownloadURL());
    });
  });

  describe('Course Media', () => {
    it('DENIED: Unenrolled student read video', async () => {
      const storage = testEnv.authenticatedContext('student_1').storage();
      await assertFails(storage.ref('courses/course_1/videos/vid.mp4').getDownloadURL());
    });

    it('ALLOWED: Enrolled student read video', async () => {
      await testEnv.withSecurityRulesDisabled(async (adminDb) => {
        await adminDb.firestore().collection('enrollments').doc('student_1_course_1').set({ status: 'approved' });
      });
      const storage = testEnv.authenticatedContext('student_1').storage();
      await assertSucceeds(storage.ref('courses/course_1/videos/vid.mp4').getDownloadURL());
    });

    it('DENIED: Enrolled student delete video', async () => {
      await testEnv.withSecurityRulesDisabled(async (adminDb) => {
        await adminDb.firestore().collection('enrollments').doc('student_1_course_1').set({ status: 'approved' });
      });
      const storage = testEnv.authenticatedContext('student_1').storage();
      await assertFails(storage.ref('courses/course_1/videos/vid.mp4').delete());
    });

    it('DENIED: Another instructor upload', async () => {
      await testEnv.withSecurityRulesDisabled(async (adminDb) => {
        await adminDb.firestore().collection('courses').doc('course_1').set({ instructorId: 'instructor_real' });
      });
      const storage = testEnv.authenticatedContext('instructor_fake', { role: 'instructor' }).storage();
      await assertFails(storage.ref('courses/course_1/videos/vid.mp4').put(Buffer.from('video')));
    });

    it('ALLOWED: Instructor upload to own course', async () => {
      await testEnv.withSecurityRulesDisabled(async (adminDb) => {
        await adminDb.firestore().collection('courses').doc('course_1').set({ instructorId: 'instructor_real' });
      });
      const storage = testEnv.authenticatedContext('instructor_real', { role: 'instructor' }).storage();
      await assertSucceeds(storage.ref('courses/course_1/videos/vid.mp4').put(Buffer.from('video')));
    });
    
    it('ALLOWED: Admin read/upload/delete', async () => {
      const storage = testEnv.authenticatedContext('admin_1', { role: 'admin' }).storage();
      await assertSucceeds(storage.ref('courses/course_1/videos/vid.mp4').getDownloadURL());
      await assertSucceeds(storage.ref('courses/course_1/videos/vid.mp4').put(Buffer.from('vid')));
      await assertSucceeds(storage.ref('courses/course_1/videos/vid.mp4').delete());
    });
  });

  describe('courses_media path', () => {
    it('DENIED: Unauthenticated read', async () => {
      const storage = testEnv.unauthenticatedContext().storage();
      await assertFails(storage.ref('courses_media/file.mp4').getDownloadURL());
    });
    
    it('DENIED: Authenticated read', async () => {
      const storage = testEnv.authenticatedContext('student_1').storage();
      await assertFails(storage.ref('courses_media/file.mp4').getDownloadURL());
    });
    
    it('ALLOWED: Admin read', async () => {
      const storage = testEnv.authenticatedContext('admin_1', { role: 'admin' }).storage();
      await assertSucceeds(storage.ref('courses_media/file.mp4').getDownloadURL());
    });
  });
});

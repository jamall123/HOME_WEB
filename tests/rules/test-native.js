const crypto = require('crypto');

const PROJECT_ID = "jhomeweb-9ee56";
const FIRESTORE_URL = `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const STORAGE_URL = `http://127.0.0.1:9199/v0/b/${PROJECT_ID}.firebasestorage.app/o`;

function createToken(payload) {
    if (!payload) return null;
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url').replace(/=/g, '');
    const fullPayload = {
        iss: 'https://securetoken.google.com/' + PROJECT_ID,
        aud: PROJECT_ID,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
        sub: payload.uid,
        user_id: payload.uid,
        ...payload
    };
    const body = Buffer.from(JSON.stringify(fullPayload)).toString('base64url').replace(/=/g, '');
    return `${header}.${body}.`;
}

async function request(url, method = 'GET', authPayload = null, body = null) {
    const headers = {};
    if (authPayload) {
        headers['Authorization'] = `Bearer ${createToken(authPayload)}`;
    }
    if (body) {
        headers['Content-Type'] = 'application/json';
    }
    const options = { method, headers };
    if (body) {
        options.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(url, options);
    return res.status;
}

const admin = require('../../functions/node_modules/firebase-admin');

process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

async function runTests() {
    console.log("Running Security Rules Tests...");
    let passed = 0;
    let failed = 0;

    const assert = (name, expectedStatus, actualStatus) => {
        if (expectedStatus === actualStatus || (expectedStatus === 403 && (actualStatus === 403 || actualStatus === 401))) {
            console.log(`✅ [PASS] ${name}`);
            passed++;
        } else {
            console.log(`❌ [FAIL] ${name} (Expected: ${expectedStatus}, Got: ${actualStatus})`);
            failed++;
        }
    };

    const studentAuth = { uid: 'student1', email: 'stu@test.com', role: 'student' };
    const adminAuth = { uid: 'admin1', email: 'admin@test.com', role: 'admin' };
    const instAuth = { uid: 'inst1', email: 'inst@test.com', role: 'instructor' };

    // Set up data as Admin SDK (bypasses rules)
    await db.collection('courses').doc('course1').set({ instructorId: 'inst1' });
    await db.collection('enrollments').doc('student1_course1').set({ status: 'approved', courseId: 'course1' });
    await db.collection('users').doc('student1').set({ role: 'student' });
    await db.collection('users').doc('admin1').set({ role: 'admin' });

    console.log("Enrollment seeded via Admin SDK");

    // FIRESTORE TESTS
    console.log("\n--- Firestore Tests ---");
    assert("Anon Read Private Data", 403, await request(`${FIRESTORE_URL}/users/student1`, 'GET'));
    assert("Anon Write Enrollment", 403, await request(`${FIRESTORE_URL}/enrollments/enroll1`, 'PATCH', null, { fields: { status: { stringValue: 'approved' } } }));
    
    assert("Student Read Another User", 403, await request(`${FIRESTORE_URL}/users/admin1`, 'GET', studentAuth));
    assert("Student Escalate Role", 403, await request(`${FIRESTORE_URL}/users/student1?updateMask.fieldPaths=role`, 'PATCH', studentAuth, { fields: { role: { stringValue: 'admin' } } }));
    assert("Student Modify Enrollment", 403, await request(`${FIRESTORE_URL}/enrollments/student1_course1`, 'PATCH', studentAuth, { fields: { status: { stringValue: 'approved' } } }));

    // Note: To test instructor update, we provide the full object as required by firestore rules sometimes, but for rules unit testing patch should just work.
    assert("Instructor Modify Admin Data", 403, await request(`${FIRESTORE_URL}/users/admin1`, 'PATCH', instAuth, { fields: { name: { stringValue: 'Hack' } } }));

    assert("Admin Read Any Data", 200, await request(`${FIRESTORE_URL}/users/student1`, 'GET', adminAuth));
    
    // STORAGE TESTS
    console.log("\n--- Storage Tests ---");
    async function upload(path, auth, contentType = 'image/jpeg') {
        const url = `${STORAGE_URL}?name=${encodeURIComponent(path)}`;
        const headers = { 'Content-Type': contentType };
        if (auth) headers['Authorization'] = `Bearer ${createToken(auth)}`;
        const res = await fetch(url, { method: 'POST', headers, body: 'fake-data' });
        return res.status;
    }
    
    async function download(path, auth) {
        const url = `${STORAGE_URL}/${encodeURIComponent(path)}?alt=media`;
        const headers = {};
        if (auth) headers['Authorization'] = `Bearer ${createToken(auth)}`;
        const res = await fetch(url, { method: 'GET', headers });
        return res.status;
    }

    assert("Anon Upload Receipt", 403, await upload('receipts/course1/anon.jpg', null));
    assert("Student Upload Own Receipt", 200, await upload('receipts/course1/student1_course1.jpg', studentAuth));
    assert("Student Upload Unsupported Mime", 403, await upload('receipts/course1/student1_course1.exe', studentAuth, 'application/x-msdownload'));
    assert("Student Overwrite Receipt", 403, await upload('receipts/course1/student1_course1.jpg', studentAuth));
    assert("Student Delete Another Receipt", 403, await request(`${STORAGE_URL}/${encodeURIComponent('receipts/course1/other.jpg')}`, 'DELETE', studentAuth));
    
    // Create dummy video to read
    await upload('courses/course2/videos/vid.mp4', adminAuth, 'video/mp4');
    await upload('courses/course1/videos/vid.mp4', adminAuth, 'video/mp4');

    assert("Unenrolled Student Read Video", 403, await download('courses/course2/videos/vid.mp4', studentAuth));
    assert("Enrolled Student Read Video", 200, await download('courses/course1/videos/vid.mp4', studentAuth));
    assert("Enrolled Student Upload Video", 403, await upload('courses/course1/videos/vid2.mp4', studentAuth, 'video/mp4'));
    
    assert("Instructor Upload Video", 200, await upload('courses/course1/videos/inst.mp4', instAuth, 'video/mp4'));
    assert("Admin Upload Video", 200, await upload('courses/course2/videos/admin.mp4', adminAuth, 'video/mp4'));

    console.log(`\nResults: ${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(e => { console.error(e); process.exit(1); });

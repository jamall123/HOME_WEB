import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'fs';

const virtualConsole = new VirtualConsole();
virtualConsole.on("error", (e) => { console.error("BROWSER ERROR:", e); });
virtualConsole.on("warn", (w) => { console.warn("BROWSER WARN:", w); });
virtualConsole.on("log", (l) => { console.log("BROWSER LOG:", l); });
virtualConsole.on("jsdomError", (e) => { console.error("JSDOM ERROR:", e); });

const html = fs.readFileSync('dist/course-room.html', 'utf8');

const dom = new JSDOM(html, {
  url: 'http://localhost/course-room.html',
  runScripts: 'dangerously',
  resources: 'usable',
  virtualConsole
});
setTimeout(() => {
    console.log("Done waiting.");
    process.exit(0);
}, 3000);

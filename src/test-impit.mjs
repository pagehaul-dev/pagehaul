const impit = require('impit');
console.log('impit.Ipit:', impit.Ipit);
console.log('typeof:', typeof impit.Ipit);
const profiles = [
  'chrome116',
  'chrome124',
  'chrome131',
  'chrome136',
  'chrome142',
  'firefox128',
  'firefox133',
  'firefox135',
  'firefox144',
  'ios17',
  'ios18',
];
for (const p of profiles) {
  try {
    new impit.Ipit({ browser: p, followRedirects: false });
    console.log('OK:', p);
  } catch (e) {
    console.log('FAIL:', p, '-', e.message.slice(0, 100));
  }
}

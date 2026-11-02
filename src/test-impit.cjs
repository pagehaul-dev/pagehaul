/* global console */
const impit = require('impit');
const Impit = impit["Impit"];
console.log('Impit:', Impit);
console.log('typeof:', typeof Impit);
const profiles = ['chrome116', 'chrome124', 'chrome131', 'chrome136', 'chrome142', 'firefox128', 'firefox133', 'firefox135', 'firefox144', 'ios17', 'ios18'];
for (const p of profiles) {
  try {
    new Impit({ browser: p, followRedirects: false });
    console.log('OK:', p);
  } catch (e) {
    console.log('FAIL:', p, '-', e.message.slice(0, 100));
  }
}

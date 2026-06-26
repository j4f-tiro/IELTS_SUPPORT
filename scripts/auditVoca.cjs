const fs = require('path') && require('fs');
const path = require('path');
const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'content', 'vocab.json'), 'utf8'));
const AUDIO = path.join(__dirname, '..', 'public', 'audio');
const vc = d.filter((v) => v.id.startsWith('vc-'));

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function hasWord(ex, w) { return new RegExp(esc(w) + '[a-z]*', 'i').test(ex); }

let noMeaning = 0, noDef = 0, noEx = 0, exMiss = 0, noIpa = 0, badIpa = 0, noAudio = 0, audioMiss = 0, noExAudio = 0, dup = 0;
const exMissList = [], badIpaList = [], audioMissList = [];
const ids = new Set();
for (const v of vc) {
  if (ids.has(v.id)) dup++; ids.add(v.id);
  if (!v.meaning_vi) noMeaning++;
  if (!v.meaning_en) noDef++;
  if (!v.example) noEx++;
  else if (!hasWord(v.example, v.word)) { exMiss++; if (exMissList.length < 15) exMissList.push(v.word); }
  if (!v.ipa) noIpa++;
  else if (!/[/[]/.test(v.ipa)) { badIpa++; if (badIpaList.length < 15) badIpaList.push(v.word + ':' + v.ipa); }
  if (!v.audio_url) noAudio++;
  else if (!fs.existsSync(path.join(AUDIO, v.audio_url))) { audioMiss++; if (audioMissList.length < 10) audioMissList.push(v.audio_url); }
  if (v.example && !v.audio_example_url) noExAudio++;
}
console.log('tổng thẻ vc:', vc.length);
console.log('thiếu meaning_vi:', noMeaning);
console.log('thiếu definition(EN):', noDef);
console.log('thiếu example:', noEx);
console.log('example KHÔNG chứa từ (cloze hỏng):', exMiss, exMissList.length ? exMissList : '');
console.log('thiếu IPA:', noIpa);
console.log('IPA không có dấu // hoặc []:', badIpa, badIpaList.length ? badIpaList : '');
console.log('thiếu audio_url:', noAudio);
console.log('audio_url trỏ file KHÔNG tồn tại:', audioMiss, audioMissList.length ? audioMissList : '');
console.log('có example nhưng thiếu audio_example:', noExAudio);
console.log('id trùng:', dup);

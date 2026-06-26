const fs = require('fs');
const path = require('path');
const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'content', 'vocab.json'), 'utf8'));
const AUDIO = path.join(__dirname, '..', 'public', 'audio');
const ph = d.filter((v) => v.id.startsWith('ph-'));

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function has(ex, w) { return new RegExp(esc(w) + '[a-z]*', 'i').test(ex); }

let noMean = 0, noEx = 0, exMiss = 0, noAudio = 0, audMiss = 0, noExAud = 0;
const miss = [];
for (const v of ph) {
  if (!v.meaning_vi) noMean++;
  if (!v.example) { noEx++; continue; }
  if (!has(v.example, v.word)) { exMiss++; if (miss.length < 12) miss.push(v.word); }
  if (!v.audio_url) noAudio++;
  else if (!fs.existsSync(path.join(AUDIO, v.audio_url))) audMiss++;
  if (v.example && !v.audio_example_url) noExAud++;
}
console.log('tổng cụm ph-:', ph.length);
console.log('thiếu meaning_vi:', noMean, '| thiếu example:', noEx, '| ví dụ KHÔNG chứa cụm:', exMiss, miss);
console.log('thiếu audio:', noAudio, '| audio file thiếu:', audMiss, '| thiếu audio ví dụ:', noExAud);
const decks = {};
for (const v of d) decks[v.deck] = (decks[v.deck] || 0) + 1;
console.log('decks cụm:', Object.entries(decks).filter(([k]) => k.includes('Cụm')));

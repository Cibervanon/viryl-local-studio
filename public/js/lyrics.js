const LRC_LINE_RE = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
const ENHANCED_WORD_RE = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)/g;

function parseStamp(m, s, frac) {
  const mins = Number(m);
  const secs = Number(s);
  const ms = frac ? Number(String(frac).padEnd(3, '0')) / 1000 : 0;
  return Number((mins * 60 + secs + ms).toFixed(2));
}

function parseSrtTime(str) {
  const m = String(str || '').trim().match(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/);
  if (!m) return 0;
  return Number((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000).toFixed(2));
}

export function parseImportedLyricsFile(content, filename = '', totalDuration = 15, offsetSec = 0) {
  const lower = filename.toLowerCase();

  // 1. WhisperX JSON format ({ segments: [{ start, end, text, words: [{ word, start, end }] }] })
  if (lower.endsWith('.json') || content.trim().startsWith('{')) {
    try {
      const json = JSON.parse(content);
      const segments = Array.isArray(json.segments) ? json.segments : Array.isArray(json) ? json : [];
      const lines = [];
      for (const seg of segments) {
        const text = String(seg.text || '').trim();
        if (!text) continue;
        const start = Math.max(0, Number((Number(seg.start || 0) - offsetSec).toFixed(2)));
        const words = Array.isArray(seg.words)
          ? seg.words
              .filter((w) => w && w.word && Number.isFinite(Number(w.start)))
              .map((w) => ({
                word: String(w.word).trim(),
                time: Math.max(0, Number((Number(w.start) - offsetSec).toFixed(2))),
                end: Number.isFinite(Number(w.end)) ? Math.max(0, Number((Number(w.end) - offsetSec).toFixed(2))) : null,
              }))
          : null;
        lines.push({ time: start, text, ...(words && words.length ? { words } : {}) });
      }
      if (lines.length > 0) return lines;
    } catch {
      // fall through to text parser
    }
  }

  // 2. SRT / VTT format
  if (lower.endsWith('.srt') || lower.endsWith('.vtt') || content.includes('-->')) {
    const blocks = content.replace(/\r/g, '').split(/\n\n+/);
    const lines = [];
    for (const block of blocks) {
      const rows = block.split('\n').map((r) => r.trim()).filter(Boolean);
      const timeRowIdx = rows.findIndex((r) => r.includes('-->'));
      if (timeRowIdx === -1) continue;
      const startPart = rows[timeRowIdx].split('-->')[0];
      const t = Math.max(0, Number((parseSrtTime(startPart) - offsetSec).toFixed(2)));
      const text = rows.slice(timeRowIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      if (text) lines.push({ time: t, text });
    }
    if (lines.length > 0) return lines;
  }

  // 3. Standard or Enhanced LRC / Plain text
  return parseLyricsText(content, totalDuration);
}

export function parseLyricsText(rawText, totalDuration = 15) {
  const rawLines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (rawLines.length === 0) return [];

  const parsed = [];
  let hasAnyTimestamp = false;

  for (const line of rawLines) {
    const m = line.match(LRC_LINE_RE);
    if (m) {
      hasAnyTimestamp = true;
      const lineTime = parseStamp(m[1], m[2], m[3]);
      const rest = (m[4] || '').trim();
      if (!rest) continue;

      // Check Enhanced LRC word timestamps: <mm:ss.xx> word
      const words = [];
      let wm;
      ENHANCED_WORD_RE.lastIndex = 0;
      while ((wm = ENHANCED_WORD_RE.exec(rest)) !== null) {
        const wt = parseStamp(wm[1], wm[2], wm[3]);
        const wtext = wm[4].trim();
        if (wtext) words.push({ word: wtext, time: wt });
      }

      if (words.length > 0) {
        parsed.push({
          time: lineTime,
          text: words.map((w) => w.word).join(' '),
          words,
        });
      } else {
        parsed.push({ time: lineTime, text: rest });
      }
    } else if (!line.startsWith('[')) {
      parsed.push({ time: null, text: line });
    }
  }

  if (!hasAnyTimestamp) {
    return distributeLyricTimes(parsed, totalDuration);
  }

  const step = totalDuration / Math.max(1, parsed.length);
  let lastTime = 0;
  for (let i = 0; i < parsed.length; i++) {
    if (parsed[i].time === null) {
      parsed[i].time = Number((lastTime + step * 0.8).toFixed(2));
    }
    lastTime = parsed[i].time;
  }

  parsed.sort((a, b) => a.time - b.time);
  return parsed;
}

export function distributeLyricTimes(lines, totalDuration = 15, outroReserve = 0) {
  const usable = Math.max(2, totalDuration - outroReserve - 0.5);
  const count = lines.length;
  if (count === 0) return [];
  const interval = usable / count;
  return lines.map((item, idx) => ({
    time: Number((idx * interval + 0.3).toFixed(2)),
    text: typeof item === 'string' ? item : item.text,
  }));
}

export function serializeLyricsToLrc(timedLines) {
  return (timedLines || [])
    .map((line) => {
      const t = Math.max(0, Number(line.time) || 0);
      const mins = String(Math.floor(t / 60)).padStart(2, '0');
      const secs = (t % 60).toFixed(2).padStart(5, '0');
      if (Array.isArray(line.words) && line.words.length > 0) {
        const wStr = line.words
          .map((w) => {
            const wt = Math.max(0, Number(w.time) || 0);
            const wm = String(Math.floor(wt / 60)).padStart(2, '0');
            const ws = (wt % 60).toFixed(2).padStart(5, '0');
            return `<${wm}:${ws}> ${w.word}`;
          })
          .join(' ');
        return `[${mins}:${secs}] ${wStr}`;
      }
      return `[${mins}:${secs}] ${line.text}`;
    })
    .join('\n');
}

export function serializeLyricsToSrt(timedLines, totalDuration = 15) {
  const fmt = (sec) => {
    const s = Math.max(0, Number(sec) || 0);
    const hrs = String(Math.floor(s / 3600)).padStart(2, '0');
    const mins = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const secs = String(Math.floor(s % 60)).padStart(2, '0');
    const ms = String(Math.round((s % 1) * 1000)).padStart(3, '0');
    return `${hrs}:${mins}:${secs},${ms}`;
  };
  const src = timedLines || [];
  return src
    .map((line, i) => {
      const start = Math.max(0, Number(line.time) || 0);
      const lastWord = Array.isArray(line.words) && line.words.length ? line.words[line.words.length - 1] : null;
      const nextStart = i + 1 < src.length ? Number(src[i + 1].time) : totalDuration;
      const endCandidate =
        lastWord && Number.isFinite(Number(lastWord.end))
          ? Math.min(nextStart, Number(lastWord.end) + 0.25)
          : Math.min(nextStart, start + 3.0);
      const end = Math.max(start + 0.25, endCandidate);
      return `${i + 1}\n${fmt(start)} --> ${fmt(end)}\n${line.text || ''}`;
    })
    .join('\n\n');
}

export function hasWordLevelTimings(timedLines) {
  return (timedLines || []).some((l) => Array.isArray(l.words) && l.words.length > 0);
}

/**
 * Splits long lyric lines (> maxWords) into short punchy blocks (e.g. 3-4 words)
 * preserving exact word timestamps when available or distributing cleanly.
 */
export function splitLongLyricLines(timedLines, maxWords = 4, totalDuration = 15) {
  const result = [];
  const src = timedLines || [];
  for (let i = 0; i < src.length; i++) {
    const line = src[i];
    const nextStart = i + 1 < src.length ? src[i + 1].time : totalDuration;
    const lineDur = Math.max(0.4, nextStart - line.time);

    if (Array.isArray(line.words) && line.words.length > maxWords) {
      for (let j = 0; j < line.words.length; j += maxWords) {
        const chunk = line.words.slice(j, j + maxWords);
        result.push({
          time: chunk[0].time,
          text: chunk.map((w) => w.word).join(' '),
          words: chunk,
        });
      }
      continue;
    }

    const tokens = String(line.text || '').split(/\s+/).filter(Boolean);
    if (tokens.length > maxWords) {
      const chunks = [];
      for (let j = 0; j < tokens.length; j += maxWords) {
        chunks.push(tokens.slice(j, j + maxWords));
      }
      const chunkDur = lineDur / chunks.length;
      chunks.forEach((ch, ci) => {
        const cStart = Number((line.time + ci * chunkDur).toFixed(2));
        const wStep = chunkDur / ch.length;
        const words = ch.map((w, wi) => ({
          word: w,
          time: Number((cStart + wi * wStep).toFixed(2)),
          end: Number((cStart + (wi + 1) * wStep).toFixed(2)),
        }));
        result.push({
          time: cStart,
          text: ch.join(' '),
          words,
        });
      });
    } else {
      result.push(line);
    }
  }
  return result;
}

/**
 * Ensures every line has an explicit words[] array so the user can click any word
 * to adjust its exact timestamp.
 */
export function ensureLineWordTimings(timedLines, totalDuration = 15) {
  const src = timedLines || [];
  for (let i = 0; i < src.length; i++) {
    const line = src[i];
    if (Array.isArray(line.words) && line.words.length > 0) continue;
    const tokens = String(line.text || '').split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const nextStart = i + 1 < src.length ? src[i + 1].time : totalDuration;
    const lineDur = Math.max(0.4, nextStart - line.time);
    const step = lineDur / tokens.length;
    line.words = tokens.map((w, wi) => ({
      word: w,
      time: Number((line.time + wi * step).toFixed(2)),
      end: Number((line.time + (wi + 1) * step).toFixed(2)),
    }));
  }
  return src;
}

/**
 * Returns the active line AND the active word index + progress at time t.
 * Uses exact WhisperX/Enhanced-LRC word timestamps when present,
 * or smoothly interpolates words across the line's duration otherwise.
 */
export function getActiveLyricState(timedLines, t, totalDuration = 15) {
  if (!timedLines || timedLines.length === 0) return null;
  let idx = -1;
  for (let i = 0; i < timedLines.length; i++) {
    if (timedLines[i].time <= t + 0.03) idx = i;
    else break;
  }
  if (idx === -1) return null;

  const line = timedLines[idx];
  const nextStart = idx + 1 < timedLines.length ? timedLines[idx + 1].time : totalDuration;
  const lineDur = Math.max(0.35, nextStart - line.time);
  const elapsedInLine = Math.max(0, t - line.time);

  // Exact word timings if available
  if (Array.isArray(line.words) && line.words.length > 0) {
    let wIdx = 0;
    for (let i = 0; i < line.words.length; i++) {
      if (line.words[i].time <= t + 0.03) wIdx = i;
      else break;
    }

    const activeWordObj = line.words[wIdx];
    const lastWordObj = line.words[line.words.length - 1];
    const nextWordObj = wIdx + 1 < line.words.length ? line.words[wIdx + 1] : null;

    // Hide during silence AFTER the last word of the line finishes
    const lastEnd = Number.isFinite(Number(lastWordObj?.end)) ? Number(lastWordObj.end) : null;
    if (lastEnd !== null && t > lastEnd + 0.55) {
      return null;
    }
    // Fallback if no explicit `end` timestamps: hide during long gaps between lines
    if (lastEnd === null && nextStart - lastWordObj.time > 2.8 && t > lastWordObj.time + 1.65) {
      return null;
    }

    // Hide during a noticeable pause/silence BETWEEN two words in the same line
    const curEnd = Number.isFinite(Number(activeWordObj?.end)) ? Number(activeWordObj.end) : null;
    if (nextWordObj && curEnd !== null && nextWordObj.time - curEnd > 0.9 && t > curEnd + 0.45) {
      return null;
    }

    const wordAge = Math.max(0, t - activeWordObj.time);
    return {
      index: idx,
      text: line.text,
      words: line.words.map((w) => w.word),
      activeWordIndex: wIdx,
      activeWord: activeWordObj.word,
      wordAge,
      lineAge: elapsedInLine,
      isWordSynced: true,
    };
  }

  // Fallback for lines without word timings: hide on long instrumental gaps
  const words = line.text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  if (lineDur > 3.6 && elapsedInLine > Math.max(2.2, words.length * 0.55 + 0.8)) {
    return null;
  }

  // Smooth word interpolation across line duration
  const effectiveDur = Math.min(lineDur, Math.max(1.2, words.length * 0.65));
  const wordDur = effectiveDur / words.length;
  const wIdx = Math.min(words.length - 1, Math.floor(elapsedInLine / Math.max(0.08, wordDur)));
  const wordAge = Math.max(0, elapsedInLine - wIdx * wordDur);

  return {
    index: idx,
    text: line.text,
    words,
    activeWordIndex: wIdx,
    activeWord: words[wIdx],
    wordAge,
    lineAge: elapsedInLine,
    isWordSynced: false,
  };
}

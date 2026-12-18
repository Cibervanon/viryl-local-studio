import sys
import json
import re
import wave
import unicodedata
from difflib import SequenceMatcher
import numpy as np
from faster_whisper import WhisperModel


def load_wav_16k_mono(wav_path):
    with wave.open(wav_path, "rb") as wf:
        frames = wf.readframes(wf.getnframes())
        samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
        channels = wf.getnchannels()
        if channels > 1:
            samples = samples.reshape(-1, channels).mean(axis=1)
        dur = len(samples) / float(wf.getframerate() or 16000)
        return samples, dur


def norm_word(w):
    s = unicodedata.normalize("NFKD", str(w or "").lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", s)


def group_words_into_lines(words, max_words=5, max_gap=0.75):
    lines = []
    cur = []
    for w in words:
        if cur:
            prev = cur[-1]
            gap = w["time"] - (prev["end"] if prev["end"] is not None else prev["time"])
            ends_sentence = bool(re.search(r"[.!?…]$", prev["word"]))
            if len(cur) >= max_words or gap > max_gap or ends_sentence:
                lines.append({
                    "time": cur[0]["time"],
                    "text": " ".join(x["word"] for x in cur),
                    "words": cur,
                })
                cur = []
        cur.append(w)
    if cur:
        lines.append({
            "time": cur[0]["time"],
            "text": " ".join(x["word"] for x in cur),
            "words": cur,
        })
    return lines


def align_user_lyrics(user_lyrics_text, whisper_words, audio_duration):
    raw_lines = [l.strip() for l in str(user_lyrics_text or "").splitlines() if l.strip()]
    if not raw_lines:
        return []

    user_tokens = []
    line_ranges = []
    for li, line in enumerate(raw_lines):
        # Strip any accidental [mm:ss] prefix
        clean_line = re.sub(r"^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*", "", line).strip()
        words = [w for w in re.split(r"\s+", clean_line) if w]
        if not words:
            continue
        start_idx = len(user_tokens)
        for w in words:
            user_tokens.append({"raw": w, "norm": norm_word(w), "line": li})
        line_ranges.append((start_idx, len(user_tokens), " ".join(words)))

    n_user = len(user_tokens)
    if n_user == 0:
        return []

    # Map user tokens onto Whisper word timestamps via SequenceMatcher
    u_norms = [t["norm"] for t in user_tokens]
    w_norms = [norm_word(w["word"]) for w in whisper_words]

    assigned_times = [None] * n_user
    if whisper_words:
        sm = SequenceMatcher(None, u_norms, w_norms, autojunk=False)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "equal":
                for k in range(i2 - i1):
                    assigned_times[i1 + k] = (whisper_words[j1 + k]["time"], whisper_words[j1 + k]["end"])
            elif tag == "replace":
                # Proportionally map replaced spans if lengths are close
                u_len = i2 - i1
                w_len = j2 - j1
                if u_len > 0 and w_len > 0:
                    t_start = whisper_words[j1]["time"]
                    t_end = whisper_words[j2 - 1]["end"] or (whisper_words[j2 - 1]["time"] + 0.3)
                    span = max(0.15, t_end - t_start)
                    for k in range(u_len):
                        ws = t_start + (span * k) / u_len
                        we = t_start + (span * (k + 1)) / u_len
                        assigned_times[i1 + k] = (round(ws, 2), round(we, 2))

    # Interpolate any remaining unassigned words smoothly between anchors
    anchors = [i for i, val in enumerate(assigned_times) if val is not None]
    if not anchors:
        # No vocal match at all -> distribute cleanly across audio_duration
        usable = max(1.0, audio_duration - 0.6)
        step = usable / n_user
        for i in range(n_user):
            ts = round(0.25 + i * step, 2)
            assigned_times[i] = (ts, round(min(audio_duration, ts + step * 0.85), 2))
    else:
        # Fill before first anchor
        first = anchors[0]
        if first > 0:
            t_first = assigned_times[first][0]
            step = min(0.35, max(0.12, t_first / (first + 0.5)))
            for i in range(first):
                ts = max(0.05, round(t_first - (first - i) * step, 2))
                assigned_times[i] = (ts, round(ts + step * 0.85, 2))

        # Fill between anchors
        for a_idx in range(len(anchors) - 1):
            left = anchors[a_idx]
            right = anchors[a_idx + 1]
            gap_n = right - left - 1
            if gap_n > 0:
                t_l = assigned_times[left][1] or assigned_times[left][0]
                t_r = assigned_times[right][0]
                span = max(0.1, t_r - t_l)
                step = span / (gap_n + 1)
                for k in range(1, gap_n + 1):
                    ts = round(t_l + step * k - step * 0.5, 2)
                    assigned_times[left + k] = (max(0.0, ts), round(max(0.0, ts + step * 0.8), 2))

        # Fill after last anchor
        last = anchors[-1]
        rem = n_user - 1 - last
        if rem > 0:
            t_last = assigned_times[last][1] or (assigned_times[last][0] + 0.25)
            avail = max(0.4, audio_duration - t_last - 0.2)
            step = min(0.38, max(0.12, avail / rem))
            for k in range(1, rem + 1):
                ts = min(audio_duration - 0.1, round(t_last + (k - 1) * step, 2))
                assigned_times[last + k] = (ts, round(min(audio_duration, ts + step * 0.85), 2))

    # Build final lines preserving user's exact lines and words
    aligned_lines = []
    for s_idx, e_idx, full_text in line_ranges:
        words_out = []
        for idx in range(s_idx, e_idx):
            ts, te = assigned_times[idx]
            words_out.append({
                "word": user_tokens[idx]["raw"],
                "time": round(max(0.0, ts), 2),
                "end": round(max(ts, te), 2),
            })
        aligned_lines.append({
            "time": words_out[0]["time"],
            "text": full_text,
            "words": words_out,
        })
    return aligned_lines


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Falta la ruta del archivo de audio."}))
        sys.exit(1)

    audio_path = sys.argv[1]
    model_size = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else "base"
    language = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] not in ("", "auto") else None
    user_lyrics_file = sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else None

    user_lyrics = ""
    if user_lyrics_file:
        try:
            with open(user_lyrics_file, "r", encoding="utf-8") as f:
                user_lyrics = f.read().strip()
        except Exception:
            user_lyrics = ""

    audio_np, audio_dur = load_wav_16k_mono(audio_path)
    model = WhisperModel(model_size, device="cpu", compute_type="int8")

    # Use pasted lyrics as initial_prompt when provided (huge accuracy boost on songs!)
    prompt_hint = " ".join(user_lyrics.split())[:220] if user_lyrics else None

    segments, info = model.transcribe(
        audio_np,
        language=language,
        initial_prompt=prompt_hint,
        word_timestamps=True,
        vad_filter=False,
        beam_size=1 if model_size in ("tiny", "base") else 2,
        condition_on_previous_text=False,
    )

    all_words = []
    for seg in segments:
        if getattr(seg, "words", None):
            for w in seg.words:
                txt = (w.word or "").strip()
                if not txt:
                    continue
                all_words.append({
                    "word": txt,
                    "time": round(max(0.0, float(w.start)), 2),
                    "end": round(max(0.0, float(w.end)), 2),
                })
        else:
            txt = (seg.text or "").strip()
            if txt:
                all_words.append({
                    "word": txt,
                    "time": round(max(0.0, float(seg.start)), 2),
                    "end": round(max(0.0, float(seg.end)), 2),
                })

    if user_lyrics:
        lines = align_user_lyrics(user_lyrics, all_words, audio_dur)
        mode = "aligned"
        word_count = sum(len(l["words"]) for l in lines)
    else:
        lines = group_words_into_lines(all_words, max_words=5, max_gap=0.75)
        mode = "transcribed"
        word_count = len(all_words)

    out = {
        "language": getattr(info, "language", language or "auto"),
        "languageProbability": round(float(getattr(info, "language_probability", 0.0)), 2),
        "model": model_size,
        "mode": mode,
        "lines": lines,
        "wordCount": word_count,
    }
    sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()

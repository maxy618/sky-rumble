import json
import os
import re
import subprocess
import time
import urllib.request
from pathlib import Path

ROOT = Path("d:/battle-game")
RAW_DIR = ROOT / "raw_audio"
OUT_DIR = ROOT / "public" / "assets" / "audio"
CREDITS_PATH = ROOT / "CREDITS.md"

SOURCES = [
    {
        "id": "engine_radial",
        "page": "https://commons.wikimedia.org/wiki/File:Stanton_Special_Cropduster_(1953).ogg",
        "url": "https://upload.wikimedia.org/wikipedia/commons/7/71/Stanton_Special_Cropduster_%281953%29.ogg",
        "ext": ".ogg",
        "license": "CC BY-SA 3.0",
        "author": "Edvvc (Wikimedia Commons)",
        "mode": "loop",
        "channels": 1,
        "target_lufs": -14,
        # Pick steady mid-portion of the 1953 radial/piston prop plane pass
        "ss": 2.0,
        "dur": 4.2,
        "xfade": 0.65,
    },
    {
        "id": "flyby",
        "page": "https://commons.wikimedia.org/wiki/File:Spitfire_fly_past_at_RAF_Halton.ogg",
        "url": "https://upload.wikimedia.org/wikipedia/commons/e/e5/Spitfire_fly_past_at_RAF_Halton.ogg",
        "ext": ".ogg",
        "license": "CC BY-SA 3.0",
        "author": "LouiseBrown1981 (Wikimedia Commons)",
        "mode": "oneshot",
        "channels": 1,
        "target_lufs": -14,
        "ss": 1.0,
        "dur": 3.5,
    },
    {
        "id": "mg_762",
        "page": "https://opengameart.org/content/light-machine-gun",
        "url": "https://opengameart.org/sites/default/files/lmg_fire01.mp3",
        "ext": ".mp3",
        "license": "CC-BY / OGA",
        "author": "OpenGameArt contributor",
        "mode": "oneshot_trim",
        "channels": 1,
        "target_lufs": -11,
        "ss": 0.0,
        "dur": 0.22,
    },
    {
        "id": "cannon_20",
        "page": "https://opengameart.org/content/cannon-fire",
        "url": "https://opengameart.org/sites/default/files/cannon_fire_0.ogg",
        "ext": ".ogg",
        "license": "CC0",
        "author": "OpenGameArt contributor",
        "mode": "oneshot_trim",
        "channels": 1,
        "target_lufs": -11,
        "ss": 0.0,
        "dur": 0.65,
    },
    {
        "id": "wind",
        "page": "https://opengameart.org/content/short-wind-sound",
        "url": "https://opengameart.org/sites/default/files/short%20wind%20sound.wav",
        "ext": ".wav",
        "license": "CC0",
        "author": "OpenGameArt contributor",
        "mode": "loop",
        "channels": 1,
        "target_lufs": -18,
        "ss": 0.2,
        "dur": 3.5,
        "xfade": 0.7,
    },
    {
        "id": "hit_metal",
        "page": "https://opengameart.org/content/metal-impact-sounds",
        "url": "https://opengameart.org/sites/default/files/clink1_0.wav",
        "ext": ".wav",
        "license": "CC0",
        "author": "OpenGameArt contributor",
        "mode": "oneshot",
        "channels": 1,
        "target_lufs": -12,
    },
    {
        "id": "wing_rip",
        "page": "https://opengameart.org/content/ingame-samples-audio",
        "url": "https://opengameart.org/sites/default/files/Impact%20MetalDust_0.wav",
        "ext": ".wav",
        "license": "CC0",
        "author": "OpenGameArt contributor",
        "mode": "oneshot",
        "channels": 1,
        "target_lufs": -10,
    },
    {
        "id": "gear_click",
        "page": "https://opengameart.org/content/equipment-click",
        "url": "https://opengameart.org/sites/default/files/equipmentclick.wav",
        "ext": ".wav",
        "license": "CC0",
        "author": "OpenGameArt contributor",
        "mode": "oneshot_trim",
        "channels": 1,
        "target_lufs": -14,
        "ss": 0.0,
        "dur": 0.35,
    },
    {
        "id": "bgm",
        "page": "https://opengameart.org/content/happy-adventure-loop",
        "url": "https://opengameart.org/sites/default/files/happy_adveture.mp3",
        "ext": ".mp3",
        "license": "CC0",
        "author": "OpenGameArt contributor",
        "mode": "loop_full",
        "channels": 2,
        "target_lufs": -19,
    },
]


def download_with_retry(url: str, dest: Path):
    if dest.exists() and dest.stat().st_size > 1024:
        return
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SkyRumbleAudioPrep/1.0",
        "Accept": "*/*",
    }
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=25) as resp:
                data = resp.read()
            if len(data) > 500:
                dest.write_bytes(data)
                return
        except Exception as e:
            print(f"urllib retry {attempt + 1} for {url}: {e}")
        try:
            subprocess.run(
                [
                    "curl.exe",
                    "-fSL",
                    "--tlsv1.2",
                    "-A",
                    headers["User-Agent"],
                    "-o",
                    str(dest),
                    url,
                ],
                check=True,
                capture_output=True,
            )
            if dest.exists() and dest.stat().st_size > 500:
                return
        except subprocess.CalledProcessError as e:
            err = (e.stderr or b"").decode("utf-8", errors="replace").strip()
            print(f"curl retry {attempt + 1} for {url}: {err}")
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed to download {url}")


def fetch_oga_metadata(page_url: str):
    if "opengameart.org" not in page_url:
        return None
    try:
        req = urllib.request.Request(page_url, headers={"User-Agent": "Mozilla/5.0"})
        html = urllib.request.urlopen(req, timeout=15).read().decode("utf-8", errors="replace")
        author_m = re.search(r'class="username"[^>]*>(.*?)</a>', html, re.S)
        lic_m = re.findall(r'creativecommons\.org/(publicdomain/zero|licenses/[^"\']+)', html)
        author = re.sub(r"<[^>]+>", "", author_m.group(1)).strip() if author_m else None
        lic = None
        if lic_m:
            raw_lic = lic_m[0]
            lic = "CC0" if "publicdomain/zero" in raw_lic else raw_lic.upper()
        return {"author": author, "license": lic}
    except Exception:
        return None


def probe_duration(path: Path) -> float:
    r = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return float(r.stdout.strip())


def build_seamless_loop(src: Path, dst_wav: Path, ss: float, dur: float, xfade: float, channels: int):
    total_dur = probe_duration(src)
    if ss + dur + xfade > total_dur:
        ss = max(0.0, total_dur - dur - xfade - 0.1)
        if ss == 0.0:
            dur = max(1.0, total_dur - xfade - 0.1)

    part_a = src.parent / f"{src.stem}_a.wav"
    part_b = src.parent / f"{src.stem}_b.wav"
    # Extract main body and tail overlap, then acrossfade tail into head
    subprocess.run(
        ["ffmpeg", "-y", "-ss", str(ss), "-t", str(dur), "-i", str(src), "-ac", str(channels), "-ar", "44100", str(part_a)],
        check=True,
        capture_output=True,
    )
    # Use tail segment + head segment crossfade so loop boundary has zero discontinuity
    half = dur * 0.5
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(part_a),
            "-filter_complex",
            f"[0:a]asplit=2[s1][s2];[s1]atrim=start={half},asetpts=PTS-STARTPTS[tail];[s2]atrim=end={half},asetpts=PTS-STARTPTS[head];[tail][head]acrossfade=d={xfade}:c1=tri:c2=tri[out]",
            "-map",
            "[out]",
            str(dst_wav),
        ],
        check=True,
        capture_output=True,
    )
    part_a.unlink(missing_ok=True)
    part_b.unlink(missing_ok=True)


def process_item(item):
    raw_file = RAW_DIR / f"{item['id']}{item['ext']}"
    download_with_retry(item["url"], raw_file)

    meta = fetch_oga_metadata(item["page"])
    if meta:
        if meta.get("author"):
            item["author"] = f"{meta['author']} (OpenGameArt)"
        if meta.get("license"):
            item["license"] = meta["license"]

    work_wav = RAW_DIR / f"{item['id']}_work.wav"
    ch = item["channels"]
    mode = item["mode"]

    if mode == "loop":
        build_seamless_loop(raw_file, work_wav, item["ss"], item["dur"], item["xfade"], ch)
    elif mode == "loop_full":
        # Cleanly normalize & subtle edge fade for full track loop
        dur = probe_duration(raw_file)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(raw_file),
                "-ac",
                str(ch),
                "-ar",
                "44100",
                "-af",
                f"afade=t=in:ss=0:d=0.05,afade=t=out:st={max(0, dur - 0.15)}:d=0.15",
                str(work_wav),
            ],
            check=True,
            capture_output=True,
        )
    elif mode == "oneshot_trim":
        ss = item.get("ss", 0.0)
        dur = item.get("dur", 0.5)
        tmp_unsil = RAW_DIR / f"{item['id']}_unsil.wav"
        args = ["ffmpeg", "-y"]
        if ss > 0:
            args += ["-ss", str(ss)]
        args += ["-i", str(raw_file), "-ac", str(ch), "-ar", "44100", "-af", "silenceremove=start_periods=1:start_threshold=-42dB", str(tmp_unsil)]
        subprocess.run(args, check=True, capture_output=True)
        actual_dur = min(dur, max(0.15, probe_duration(tmp_unsil)))
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(tmp_unsil),
                "-t",
                str(actual_dur),
                "-af",
                f"afade=t=out:st={max(0.05, actual_dur - 0.04)}:d=0.04",
                str(work_wav),
            ],
            check=True,
            capture_output=True,
        )
        tmp_unsil.unlink(missing_ok=True)
    else:
        ss = item.get("ss", 0.0)
        args = ["ffmpeg", "-y"]
        if ss > 0:
            args += ["-ss", str(ss)]
        if "dur" in item:
            args += ["-t", str(item["dur"])]
        args += ["-i", str(raw_file), "-ac", str(ch), "-ar", "44100", "-af", "silenceremove=start_periods=1:start_threshold=-48dB", str(work_wav)]
        subprocess.run(args, check=True, capture_output=True)

    # Export .ogg (libvorbis) and .mp3 (libmp3lame) normalized
    ogg_out = OUT_DIR / f"{item['id']}.ogg"
    mp3_out = OUT_DIR / f"{item['id']}.mp3"
    lufs = item["target_lufs"]

    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(work_wav),
            "-af",
            f"loudnorm=I={lufs}:TP=-1.5:LRA=7",
            "-ar",
            "48000",
            "-c:a",
            "libvorbis",
            "-q:a",
            "5",
            str(ogg_out),
        ],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(work_wav),
            "-af",
            f"loudnorm=I={lufs}:TP=-1.5:LRA=7",
            "-ar",
            "48000",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "128k",
            str(mp3_out),
        ],
        check=True,
        capture_output=True,
    )

    ogg_dur = probe_duration(ogg_out)
    mp3_dur = probe_duration(mp3_out)
    assert ogg_dur > 0.08 and mp3_dur > 0.08, f"Invalid duration for {item['id']}"
    print(f"[OK] {item['id']}: ogg={ogg_dur:.2f}s ({ogg_out.stat().st_size}B), mp3={mp3_dur:.2f}s ({mp3_out.stat().st_size}B)")


def write_credits():
    lines = [
        "# Sky Rumble — Audio & Asset Credits\n",
        "All audio effects and music in **Sky Rumble** are sourced from real open-licensed recordings (CC0 / Public Domain / CC BY-SA) and processed with FFmpeg.\n",
        "| Sound Slot | Author / Source | License | Original Page |",
        "| :--- | :--- | :--- | :--- |",
    ]
    for it in SOURCES:
        lines.append(f"| `{it['id']}` | {it['author']} | {it['license']} | {it['page']} |")
    CREDITS_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for it in SOURCES:
        process_item(it)
    write_credits()
    print(f"All {len(SOURCES)} real audio assets prepared and CREDITS.md written!")


if __name__ == "__main__":
    main()

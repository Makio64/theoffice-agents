# The Office's sounds

## `page.mp3`

The pane makes one sound: `page.mp3`, a soft paper flip, when a tab, a range of the Timelapse or a page of the Month is pressed. It is always on (`hooks/register.tsx`, `turnPage`).

It was made with [ElevenLabs](https://elevenlabs.io) Sound Effects v2 (`eleven_text_to_sound_v2`, 0.5 s, prompt influence 0.6), the best of three takes of:

> Soft paper page turn, one quick flip

Then finished with ffmpeg: trimmed to the flip, a high-pass at 400 Hz, a short fade-out, peaks under −1.5 dBTP, mono MP3. The pane plays it at a gain of 0.3.

## `recap-year.aac`

The music of the recap's film of a year (`lib/recap-year.mjs`), put in every film that **Share** makes of a whole year. The pane and the recap never play it by themselves. Without this file the film is silent.

It is a score made with ElevenLabs Music at 120 bpm, cut to the film's beats with The Office's own pops and thuds over it, then limited and encoded with ffmpeg. `node promo/recap.mjs --score` makes it again, after any change of the film's cut.

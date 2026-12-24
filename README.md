# Dotblink

Turn a photo or a short clip into a dot-matrix keepsake to send someone you love.

- **Eyes blink.** A still photo of a face blinks back (face landmarks, on device).
- **Flowers move in a breeze**, with petals falling.
- **Subject lifts off the background**, dots swirl in, glow, and your line assembles from dots.
- **Clips keep their own motion** (first 5 seconds, no sound).
- **Pull back** from a close-up of their eyes to the whole picture.
- **Any photo size** fits the frame; a soft blurred copy fills spare space.
- **Choose area** to keep just part of the picture.
- **Your line** appears at the end.
- Save as MP4 (1080px: story, post or square) or PNG.

Nothing is uploaded. No build step, no server, no accounts.

## Run

    python3 -m http.server

Open http://localhost:8000. Any static host works (GitHub Pages: deploy from the `main` branch, root).

## Limits

Blinks work best on clear, front-facing faces; glasses or tilted heads can look odd. Tap the picture to move the close-up. Browsers without an H.264 encoder record in real time and may save WebM.

## Credits

[MediaPipe Face Mesh](https://github.com/google-ai-edge/mediapipe) (Apache-2.0), [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (MIT), Doto and Space Grotesk fonts (OFL). App code: MIT.

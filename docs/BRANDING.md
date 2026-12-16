# Backseat Movies branding sources

The approved blue/green neon road-trip **logo** and matching rounded-square **icon** are preserved in `branding/source/` as their original transparent PNG images. These are the approved October 19, 2026 assets, not AI redraws.

Derived app resources are committed separately in the native Android and desktop development branches:

- Android: launcher density variants, adaptive icon XML, native navy startup window background, and brand header.
- Windows/Linux: packaged EXE/AppImage icons and a short navy background splash image.
- PWA: PNG install icons, browser header image, and a brand-aligned splash artwork resource.

The **splash composition is derived** from the approved logo, navy brand color (`#08152b`), and established tagline, "One Movie. Every Screen. Together." The logo and icon were locked; a separate pre-existing final splash bitmap has not been verified.

The original source PNGs remain editable assets, and resized/composited derivatives retain their recognizable content. Do not replace the locked art with a newly generated interpretation. Branding must never alter synchronization, media access, or pairing.

## Native build dependencies

This web branding pull request can merge independently, before or after the draft standalone-client and desktop-host PRs. The native branches currently include branded app resources and will have their own build checks. None of these changes requires a Codex session.

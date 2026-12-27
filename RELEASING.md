# Releasing a new version

1. Change `VERSION` in `app.py`, for example `0.2.0`.
2. Commit, then tag and push:
   ```
   git commit -am "v0.2.0"
   git tag v0.2.0
   git push && git push --tags
   ```
3. GitHub Actions (`.github/workflows/release.yml`) builds `NP3 Editor.exe` and publishes a release with it.
4. Everyone running an older version sees "Update available" in the app's top bar the next time they open it.
   Clicking it opens the release page to download the new exe.

First-time setup: create the repository on GitHub, push this folder, and set `UPDATE_REPO = "owner/repo"` in `app.py`.

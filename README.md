# Tetsu 鉄

*Iron. A fast, friction-free workout log for the FitTransformer Titan.*

Tetsu is a small progressive web app for logging strength workouts, built for a home gym with a Titan digital-resistance cable machine, plus whatever dumbbells and bands are lying around. You pick exercises and a body map lights up the muscles you're about to hit. Each set comes pre-filled with what you did last time, so you tap ✓ and get back to work. When you finish, you get your volume against your best, new records and first-timers. It's for two or three people, runs on AWS's free tier, and is plain HTML and JavaScript over a Rust Lambda.

> **Status: live.** The first version is finished and in use, and features are still being added one reviewed pull request at a time. See [`docs/ROADMAP.md`](docs/ROADMAP.md) for what's next.

## Development

```sh
make install
make run       # http://localhost:8080, in-memory backend, dev sign-in
make check     # everything CI runs; run before pushing
```

`make run` serves `web/` and the API with an in-memory store, so data is gone when you stop it. Try the API with the dev token, where `dev:me` is the signed-in user:

```sh
curl -H 'Authorization: Bearer dev:me' http://localhost:8080/api/stats
```

The installed, offline app is off in this mode so that edits always show. To try it, run `node tools/write-version.mjs try` first, and `git checkout web` afterwards.

Requirements:

- Rust, pinned in `rust-toolchain.toml`. rustup installs it automatically.
- Node, pinned in `.nvmrc`. It's used only for dev tooling and tests; nothing from npm ships to the browser.
- OpenTofu, pinned in `.opentofu-version`.
- Building Lambda zips (`make lambda`) also needs [cargo-lambda](https://www.cargo-lambda.info/) (`pip install --require-hashes -r tools/cargo-lambda-requirements.txt`).

Deploying to AWS is covered in [`docs/DEPLOY.md`](docs/DEPLOY.md).

## How it's built

Most changes are written by Claude and land as one reviewed pull request per night. [`docs/ROADMAP.md`](docs/ROADMAP.md) is the backlog that drives it, [`docs/PLAN.md`](docs/PLAN.md) is the design, and [`CLAUDE.md`](CLAUDE.md) holds the priorities everything is judged by.

## Licence

MIT. See [`LICENSE`](LICENSE). Exercise data is derived from [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset) (MIT, text data only), and the muscle map polygons from [react-body-highlighter](https://github.com/giavinh79/react-body-highlighter) (MIT). See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

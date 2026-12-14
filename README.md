# Hash Brown

<img src="docs/assets/hash-brown-walk.gif" alt="Hash Brown walking and flipping a Bitcoin" width="160" align="right">

**Proof of Warmth** · A tiny, opt-in Bitcoin solo miner that doubles as a hand warmer.

[Open Hash Brown](https://hashbrown.wtf/)

**Try a 5-second demo** replays 10,000 hashes ending at the winning nonce of Bitcoin’s genesis block. It works without a wallet or Bitcoin network requests. The replay has no payout.

**Start warming** opens a confirmation screen. Enter your own public Bitcoin receiving address and choose **Start mining** to try for a real block. Never enter a private key or recovery phrase.

Choose **No wallet? Use Satoshi’s** to fill in the [genesis address](https://mempool.space/address/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa). If you choose **Mine for Satoshi**, any reward goes there. You receive no payout.

At one million hashes per second and difficulty 135 trillion, a minute gives you about a 1 in 10 quadrillion chance of finding a block. Expect zero earnings.

## Heat and controls

Tap the mascot to flip the coin. Each tap restarts the 3.2-second wait for the next automatic flip. Tapping in midair lets the current toss finish.

The ragtime track loops after the first interaction. Buttons click. The coin sound plays only when your tap starts a new toss. Midair taps, automatic flips and sliders stay silent. **Settings → Mute audio** silences the music and sound effects on this device. Haptics depend on browser and device support. On browsers with vibration support, each Auto-stop step gives a short, silent tick.

Mining defaults to four CPU threads. Open **Settings** to select 1–8 threads, add a WebGPU batch or request that the screen stay awake. GPU and screen wake start off. The browser may deny or release the screen lock. The demo always splits its 10,000 guesses across four CPU threads with both options off.

Light and Golden give each CPU worker 8 or 18 milliseconds per 50 ms interval. Crispy runs 35 ms batches back to back while the page is visible. The page waits for all workers and checks the timer before starting each batch. Each CPU worker checks its time every 1,024 hashes and stops the batch at 65,536 hashes. The demo keeps its 5 ms budget per 50 ms interval and fixed 10,000-hash replay.

Optional GPU batches try up to 1,024, 4,096 or 8,192 additional nonces per batch for Light, Golden or Crispy. Workers have separate nonce ranges. Each GPU session checks a historical test vector first and stops on failure.

Actual warmth and throughput depend on the device. More threads may slow down your device. Auto-stop defaults to one minute. The slider adjusts it from 30 seconds to 20 minutes in 30-second steps. Stop, hiding the tab, navigating away or losing connectivity ends the run. A Web Lock allows one session per browser storage partition.

Heat drains the battery and can shorten its life. The site cannot measure phone temperature. Keep the device uncovered and stop if it feels hot.

## Where the work happens

The `docs/` directory is a static site. All hashing runs on the visitor’s device. GitHub Pages serves the files. No pool, accounts, private keys, analytics, hosted compute or build workflow are required.

- The browser checks the mainnet tip with [PublicNode](https://bitcoin.publicnode.com/) at the start and roughly every 15 seconds. It pauses work for refreshes and stops on a failed refresh. A new block can make the preceding guesses stale.
- The browser verifies the receiving address checksum and builds a coinbase-only block locally. The single output pays the full subsidy to the supplied address. Supported addresses include native SegWit, Taproot, P2PKH and P2SH. There are no transaction fees in the block.
- A WebAssembly worker scans nonces using double SHA-256. Web Crypto independently checks any potential solution. Only a verified solution triggers [submitblock](https://developer.bitcoin.org/reference/rpc/submitblock.html) via PublicNode, making the payout script public. Public RPC availability and block propagation are best effort. The result screen also offers the raw block hex for manual submission.
- A node accepting a block does not guarantee a reward. The block must stay on the active chain, and coinbase rewards have a 100-block maturity period.

## Run locally

Use a modern browser with WebAssembly, module workers and Web Locks. Serve the included files from localhost or HTTPS.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory docs
```

Visit [localhost:8080](http://localhost:8080). To host elsewhere, serve the contents of `docs/` as static files with relative paths intact.

## Verify or rebuild

The mascot walks automatically while the page is visible. Reduced motion keeps the first pose still. The animation starts no hashing work. To check the mobile layout, run the five-second demo through the receipt and return to the menu. The card and footer should stay in place. In Settings, slide between four and five CPU threads and check that the warning leaves the controls below it in place. This does not start any workers.

During the demo, open **How it works** or **Settings**. The countdown and hash count should keep advancing, and the demo should finish even if the dialog stays open. On a short screen, scroll each dialog to the bottom and check that the top-right × stays visible and closes it.

Update cache keys in order from `worker.js` to `session.js` to `app.js` to `index.html`. When editing `docs/style.css` or `docs/app.js`, run `make test` and copy the updated asset URL from any cache key failure into `docs/index.html`. This lets returning browsers load the matching styles and script on the next page update.

`make test` uses Node.js 22.7+ and the bundled WebAssembly. Tests are offline and bounded. They cover the genesis hash, high nonces, address checksums, difficulty adjustments, coinbase construction, block serialization and worker scheduling.

`make -B` rebuilds `docs/engine.wasm` from `src/sha256.c`. Use Clang with the wasm32 target and wasm-ld. Set `CC` on the make command line if needed.

Caprasimo and DM Sans ship under the SIL Open Font License. Their licenses are in [docs/assets](docs/assets/).

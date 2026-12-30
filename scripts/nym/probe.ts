// Connects through one Nym exit and asks for one page, the way the wallet does. Prints the seconds it took, or fails.
// One process per exit, because the Nym client can connect only once. Usage: tsx scripts/nym/probe.ts <exit> <url>
import { mixFetch, setupMixTunnel } from '@nymproject/mix-fetch';
const [exit, url] = process.argv.slice(2), start = Date.now();
setTimeout(() => process.exit(1), 20_000);
try {
  await setupMixTunnel({ preferredIpr: exit, connectTimeoutMs: 15_000, iprAttemptTimeoutMs: 6_000 });
  if ((await mixFetch(url!)).status !== 200) process.exit(1);
  console.log(`took ${(Date.now() - start) / 1000}`);
  process.exit(0);
} catch { process.exit(1); }

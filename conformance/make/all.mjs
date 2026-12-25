// Makes every vector again. ECDSA signatures are randomized, so feed vectors differ byte for byte each time while
// meaning the same; commit them only when their meaning changed.
await import('./feeds.mjs');
await import('./packages.mjs');
await import('./answers.mjs');
await import('./bundles.mjs');

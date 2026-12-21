# fflate

`index.js`, `index.d.ts` and `LICENSE` are `esm/browser.js`, `esm/browser.d.ts`
and `LICENSE` of `fflate@0.8.4` from npm, unmodified. To upgrade, copy the same
three files from the new version's npm tarball, and update the integrity below.

`lib/png.ts` is the only production module that imports it (tests use
`zlibSync` to build fixtures).

## Integrity

The npm tarball of `fflate@0.8.4` has the integrity

```
sha512-31zLjOeUJqsPvFbeH42HtJbWsD1yuoqmx8qkBr34rC7FbWbN8R8wdFydoXLcT2zM+LjOdXZxUQ6e7lcub5vuoQ==
```

which `npm view fflate@0.8.4 dist.integrity` prints as well. To check that the
files here are the tarball's, from the repository root:

```bash
dir=$(mktemp -d)
curl -sSfL https://registry.npmjs.org/fflate/-/fflate-0.8.4.tgz -o "$dir/fflate.tgz"
echo "sha512-$(openssl dgst -sha512 -binary "$dir/fflate.tgz" | openssl base64 -A)"
tar -xzf "$dir/fflate.tgz" -C "$dir"
cmp "$dir/package/esm/browser.js" vendor/fflate/index.js
cmp "$dir/package/esm/browser.d.ts" vendor/fflate/index.d.ts
cmp "$dir/package/LICENSE" vendor/fflate/LICENSE
```

The `echo` must print the integrity above, and every `cmp` must print nothing.

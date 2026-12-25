# setup-xcode-action

Selects Xcode in GitHub Actions, downloading it from Apple when the runner does not have it.

```yaml
- uses: nekohasekai/setup-xcode-action@v1
  with:
    session: ${{ secrets.APPLE_SESSION }}
```

The default is the latest stable Xcode that runs on the runner's macOS. A downloaded Xcode is kept in the GitHub Actions cache, where it takes about 2.4 GB.

## Inputs

| Name | Default | Description |
| --- | --- | --- |
| `version` | `latest` | `latest`, a stable version (`27`, `27.3`), or a build (`27C47`), which can be a beta |
| `session` | | Apple session, required to download |

## Outputs

| Name | Description |
| --- | --- |
| `version` | Xcode version |
| `build` | Xcode build |
| `path` | Path of Xcode.app |

`DEVELOPER_DIR` is set for the following steps.

## Session

Apple requires signing in to download Xcode. Any Apple Account works, including one without a paid membership, and a dedicated one keeps your developer account out of CI.

```sh
npx github:nekohasekai/setup-xcode-action | gh secret set APPLE_SESSION --repo OWNER/REPO
```

Apple expires the session after a day to a month, and it is only used when the cache does not have the requested Xcode. Run the command again when a download asks for it.

## Credits

Signing in follows [XcodesLoginKit](https://github.com/XcodesOrg/XcodesLoginKit). Versions come from [Xcode Releases](https://xcodereleases.com).

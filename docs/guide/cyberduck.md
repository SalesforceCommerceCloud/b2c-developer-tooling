---
description: Browse and transfer B2C Commerce WebDAV files in Cyberduck or Mountain Duck, signing in with your Account Manager account.
---

# Cyberduck

[Cyberduck](https://cyberduck.io/) and [Mountain Duck](https://mountainduck.io/) let you browse an instance's WebDAV files on your desktop: open logs, and drag files to and from Impex or Cartridges.

`b2c setup cyberduck` creates a [connection profile](https://docs.cyberduck.io/protocols/profiles/) for your instance: a file that adds a B2C Commerce connection type to Cyberduck, already set up with the instance's WebDAV address and Account Manager sign-in. You sign in with your Account Manager account in the browser, so you don't need to create or store a WebDAV access key or password.

[![Cyberduck bookmarks for two sandboxes, with one bookmark open showing the B2C Commerce WebDAV (Account Manager) profile, the sandbox server, and the WebDAV path, ready to connect.](/screenshots/cyberduck-bookmark.png)](/screenshots/cyberduck-bookmark.png)

## Set Up

Create a profile for your instance and install it in Cyberduck:

```bash
b2c setup cyberduck --open
```

Cyberduck opens a bookmark for the instance. Connect, sign in with your account in the browser, and you're in. Cyberduck keeps you signed in.

For another instance, pass `--instance`:

```bash
b2c setup cyberduck --instance staging --open
```

You can install a profile for each of your instances.

## Start in Another Folder

The bookmark opens in Impex. To start somewhere else, such as Cartridges or Logs, pass `--root`:

```bash
b2c setup cyberduck --root cartridges --open
```

The folders you can open depend on your Business Manager roles on the instance. See [WebDAV Access](./authentication#webdav-access).

## Use Your Own Client

The profile uses the toolkit's built-in client, and ignores any API client in your configuration. To use your organization's own client instead, pass its ID with `--client-id`. See the [command reference](/cli/setup#b2c-setup-cyberduck).

## Troubleshooting

- **Sign-in doesn't finish:** close other programs that use port 8080, such as a running `b2c auth login`, and connect again.
- **You can't open a folder:** the folders you can access depend on your Business Manager roles on the instance. Ask a Business Manager administrator to grant your role access. See [WebDAV Access](./authentication#webdav-access) for the permission each folder needs.

## See Also

- [`b2c setup cyberduck` reference](/cli/setup#b2c-setup-cyberduck)
- [WebDAV commands](/cli/webdav)

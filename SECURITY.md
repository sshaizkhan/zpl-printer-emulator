# Security

This is a testing tool, so do not expose it to the internet.

- **Without a password**, which is the default, anyone who can reach the web app can use it, and its API accepts requests from any website.
- **With a [password](docs/api.md#password)**, the web app and its API can be shared on a network. Use a long one, and put a reverse proxy with HTTPS in front: over HTTP, others on the network can read the password. Everybody who has it can change all settings, including the folder that labels are saved to.
- **The TCP ports of the printers have no login**, like those of a real printer. Anyone who can reach them can print and change what the printer stores.

Fixes are made for the latest release only.

To report a vulnerability, use **Report a vulnerability** on the repository's Security tab. If that button is missing, open an issue asking for a private contact, without any details of the problem.

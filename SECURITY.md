# Security Policy

Please report private vulnerabilities through [GitHub Security Advisories](https://github.com/Sillybit-io/silly-skills/security/advisories) when possible. You may also open a GitHub issue for a security concern that is safe to disclose publicly.

This project follows a no-secrets/no-PII policy. Do not commit credentials, tokens, private information, internal references, or other sensitive data to the repository.

## Checks

Every pull request runs gitleaks, which scans the full history for committed credentials, and this repository's validator. The validator fails the build on `FORBIDDEN_CONTENT`: secret-shaped strings, email addresses other than `example.com` and noreply ones, and absolute macOS home paths and Windows drive paths anywhere in the tree. OpenSSF Scorecard reports the repository's supply-chain posture on each push to `main` and once a week.

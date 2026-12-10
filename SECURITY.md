# Security Policy

## Supported Versions

Each major version of Puma receives security updates for **five years** from the release of its first version
(x.0.0). Security updates are free of charge and are shipped as patch releases (x.y.Z) that contain security fixes
only, where technically feasible, separate from feature releases.

| Version | First release | Security updates until | Supported          |
| ------- | ------------- | ---------------------- | ------------------ |
| 1.x     | January 2026  | January 2031           | :white_check_mark: |
| < 1.0   | –             | –                      | :x:                |

Within a supported major version, the fix is provided for the latest minor version; updating to it is free of charge. Releases that contain security fixes stay available for download for at least ten years after their
publication, or until the end of the support period if that is later.

## Reporting a Vulnerability

We take the security of Puma seriously. If you discover a security vulnerability, please follow these guidelines:

### How to Report

**DO NOT** create a public GitHub issue for security vulnerabilities.

Instead, please report security vulnerabilities through one of these private channels:

- **GitHub**: [Report a vulnerability](https://github.com/ImagingTools/Puma/security/advisories/new)
  (repository → *Security* → *Report a vulnerability*)
- **Email**: security@imagingtools.de, subject `[SECURITY] Brief description of the vulnerability`

### What to Include

Please include the following information in your report:

1. **Description**: A clear description of the vulnerability
2. **Impact**: The potential impact and severity of the vulnerability
3. **Steps to Reproduce**: Detailed steps to reproduce the vulnerability
4. **Affected Components**: Which components of Puma are affected (Server, Client, SDKs, etc.)
5. **Affected Versions**: Which versions are impacted
6. **Proposed Fix** (optional): If you have suggestions for fixing the vulnerability

### Response Timeline

- **Initial Response**: Within 48 hours of receiving the report
- **Status Update**: Weekly updates on the progress of addressing the vulnerability
- **Resolution**: Security patches will be released as soon as possible, typically within 30-90 days depending on severity and complexity

### Disclosure Policy

- We follow a coordinated disclosure policy
- We request that you do not publicly disclose the vulnerability until we have released a fix
- We will acknowledge your contribution in the security advisory (unless you prefer to remain anonymous)
- After the fix is released, we publish a [GitHub Security Advisory](https://github.com/ImagingTools/Puma/security/advisories)
  with the affected and fixed versions, the severity and a CVE ID (assigned through GitHub as CVE Numbering Authority)
- Actively exploited vulnerabilities and severe incidents are reported to the competent CSIRT and ENISA as required
  by Article 14 of the EU Cyber Resilience Act, and affected users are informed

## Security Best Practices

When using Puma, we recommend following these security best practices:

### SSL/TLS Configuration

- Always use SSL/TLS for production deployments
- Use strong cipher suites and disable weak protocols (SSLv3, TLS 1.0, TLS 1.1)
- Keep OpenSSL libraries up to date
- Validate and use proper certificate management

### Authentication and Authorization

- Use strong passwords and enforce password policies
- Implement rate limiting to prevent brute force attacks
- Regularly audit user permissions and access logs
- Enable multi-factor authentication when available

### Database Security

- Use encrypted connections to databases when possible
- Follow the principle of least privilege for database access
- Regularly backup databases and test recovery procedures
- Keep SQLite, the PostgreSQL client library (libpq) and the PostgreSQL server up to date

### Dependency Management

- Regularly update all dependencies (Qt, OpenSSL, SQLite, PostgreSQL/libpq, ImtCore, ACF)
- Monitor security advisories for all dependencies
- Use dependency scanning tools to identify known vulnerabilities
- See [Docs/Dependencies.md](Docs/Dependencies.md) for a complete list of dependencies

### Server Deployment

- Run PumaServerPg/PumaServerSl with minimal required privileges
- Use firewalls to restrict network access
- Enable logging and monitoring for security events
- Keep the operating system and all system libraries patched

## Known Security Considerations

### Cryptographic Components

Puma relies on OpenSSL for cryptographic operations:
- Use OpenSSL 3.0 or later; OpenSSL 1.1.1 reached end of life in September 2023 and is not supported
- Verify that your OpenSSL build includes all necessary security patches
- Configure strong cipher suites in your server configuration

### WebSocket Security

Puma uses WebSockets for real-time communication:
- Always use WSS (WebSocket Secure) in production
- Implement proper authentication before establishing WebSocket connections
- Validate all WebSocket messages on the server side

### Database Security

PumaServerSl stores its data in SQLite, PumaServerPg in PostgreSQL (through libpq):
- Use appropriate file permissions to protect SQLite database files
- Use TLS-encrypted connections and a dedicated, least-privileged database role for PostgreSQL
- Consider encryption at rest for sensitive data
- Regularly backup database files securely

## Security Audits

We encourage security researchers and users to:
- Conduct security audits of the codebase
- Report any security concerns following our disclosure policy
- Contribute security improvements through pull requests

## Compliance

Work on meeting the requirements of the EU Cyber Resilience Act (CRA) is in progress and tracked in
[#95](https://github.com/ImagingTools/Puma/issues/95). This document describes the current state of that work; it is not
a declaration of conformity. Puma is designed with security in mind and follows industry best practices for
authentication and authorization systems; where personal data is processed, the GDPR applies to the operator.

For the current state, see:
- [Vulnerability Handling and Reporting](Docs/Security/VulnerabilityHandling.md)
- [Software Bill of Materials (SBOM)](Docs/Security/Sbom.md): curated list [Docs/SBOM.json](Docs/SBOM.json), the SBOM of each
  release with exact versions is published with the release
- [Cybersecurity Risk Analysis](Docs/Security/RiskAnalysis.md)
- [Dependencies Documentation](Docs/Dependencies.md)
- [Changelog](Docs/CHANGELOG.md)

## Updates and Notifications

To stay informed about security updates:
- Watch this repository for security advisories (*Watch* → *Custom* → *Security alerts*)
- Check the [CHANGELOG](Docs/CHANGELOG.md) for security-related updates, listed under *Security*
- Check the signature of every download before installing it: see
  [Release Integrity](Docs/Security/ReleaseIntegrity.md#checking-a-release)

## Contact

For security-related inquiries and reports:
- Email: security@imagingtools.de
- For non-security issues, please use the GitHub issue tracker

Thank you for helping keep Puma and its users secure!

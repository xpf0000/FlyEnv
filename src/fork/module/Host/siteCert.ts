import { X509Certificate } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

// macOS rejects TLS server certificates valid for more than 825 days, even when
// they are issued by a user-trusted root CA (CSSMERR_TP_CERT_SUSPENDED).
// Site certificates stay below that limit; the root CA keeps its 10-year life. (#1026)
export const SITE_CERT_MAX_LIFETIME_DAYS = 825
export const SITE_CERT_VALIDITY_DAYS = 800

export interface SiteCertSignInput {
  openssl: string
  csr: string
  crt: string
  ext: string
  caCert: string
  caKey: string
  caSerial: string
}

export interface AutoSSLHostLike {
  useSSL?: boolean
  autoSSL?: boolean
  ssl?: { cert?: string; key?: string }
}

/**
 * Extension file for an Auto SSL site certificate. The SAN covers every site
 * alias plus both loopback addresses FlyEnv writes to the hosts file.
 */
export const buildSiteCertExtension = (alias: string[], eol: string = '\n'): string => {
  let ext = `authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage=digitalSignature, nonRepudiation, keyEncipherment, dataEncipherment
extendedKeyUsage=serverAuth
subjectAltName=@alt_names

[alt_names]${eol}`
  alias.forEach((item, index) => {
    ext += `DNS.${index + 1} = ${item}${eol}`
  })
  ext += `IP.1 = 127.0.0.1${eol}`
  ext += `IP.2 = ::1${eol}`
  return ext
}

/**
 * Builds the `openssl x509 -req` command that signs a site certificate.
 * Callers pass path strings that are already quoted (or bare) the way their
 * platform's shell command expects them.
 */
export const buildSiteCertSignCommand = (input: SiteCertSignInput): string => {
  return `${input.openssl} x509 -req -in ${input.csr} -out ${input.crt} -extfile ${input.ext} -CA ${input.caCert} -CAkey ${input.caKey} -CAcreateserial -CAserial ${input.caSerial} -sha256 -days ${SITE_CERT_VALIDITY_DAYS}`
}

/** Lifetime of a PEM certificate in whole days, or null when it cannot be parsed. */
export const getSiteCertLifetimeDays = (cert: string | Buffer): number | null => {
  try {
    const x509 = new X509Certificate(cert)
    const from = Date.parse(x509.validFrom)
    const to = Date.parse(x509.validTo)
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
      return null
    }
    return Math.round((to - from) / 86400000)
  } catch {
    return null
  }
}

/** True when an existing certificate is longer-lived than macOS accepts. */
export const isLegacyAutoSSLCert = (certPath: string): boolean => {
  try {
    if (!certPath || !existsSync(certPath)) {
      return false
    }
    const days = getSiteCertLifetimeDays(readFileSync(certPath))
    return days !== null && days > SITE_CERT_MAX_LIFETIME_DAYS
  } catch {
    return false
  }
}

/** True when an Auto SSL site still uses a legacy (10-year) site certificate. */
export const isLegacyAutoSSLHost = (host: AutoSSLHostLike): boolean => {
  if (!host?.useSSL || !host?.autoSSL) {
    return false
  }
  return isLegacyAutoSSLCert(host.ssl?.cert ?? '')
}

import * as Crypto from 'expo-crypto'

const b64url = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const bytesToB64 = (bytes: Uint8Array) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

/** RFC 7636 PKCE pair (S256). The verifier never leaves the device until the code exchange. */
export const makePkce = async () => {
  const verifier = b64url(bytesToB64(Crypto.getRandomBytes(32)))
  const challenge = b64url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }))
  return { verifier, challenge }
}

/** Random nonce for Sign in with Apple; Apple signs SHA-256(raw) and the server re-checks it. */
export const makeNonce = async () => {
  const raw = b64url(bytesToB64(Crypto.getRandomBytes(24)))
  const hashed = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, raw, { encoding: Crypto.CryptoEncoding.HEX })
  return { raw, hashed }
}

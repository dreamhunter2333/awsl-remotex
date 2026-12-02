import { generateKeyPairSync, sign } from "node:crypto"
import { createServer } from "node:http"

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const kid = "fixture-signing-key"
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url")
const header = encode({ alg: "RS256", kid })
const jwks = JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" }] })

createServer((request, response) => {
  const [path] = request.url.split("?", 1)
  if (path === "/fixture-proxy-jwks") {
    response.writeHead(200, { "Content-Type": "application/json" }).end(jwks)
    return
  }
  if (path === "/assertion") {
    const now = Math.floor(Date.now() / 1000)
    const claims = encode({
      iss: "https://auth.remotex.test", aud: ["remotex-proxy-fixture"],
      sub: "fixture-operator", iat: now, exp: now + 300,
    })
    const signingInput = `${header}.${claims}`
    const signature = sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url")
    response.writeHead(200, { "X-Fixture-Proxy-JWT": `${signingInput}.${signature}` }).end()
    return
  }
  response.writeHead(404).end()
}).listen(8000)

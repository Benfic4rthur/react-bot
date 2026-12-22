const SECRET_FILE_PATTERN =
  /(^|\/)(\.env(?!\.(example|sample|template|dist)$)(\..+)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|id_rsa.*|id_ed25519.*|\.npmrc|\.pypirc|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/iu;

export const SECRET_FILE_NAMES = SECRET_FILE_PATTERN.source;

export function isSecretFile(path: string): boolean {
  return SECRET_FILE_PATTERN.test(path.replaceAll("\\", "/"));
}

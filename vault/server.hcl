api_addr = "https://vault:8200"

storage "file" {
  path = "/vault/file"
}

listener "tcp" {
  # Reachable from other Compose containers only; compose.yaml publishes no host port.
  address = "0.0.0.0:8200"
  tls_cert_file = "/run/cbp/vault.pem"
  tls_key_file = "/run/cbp/vault.key"
  tls_min_version = "tls12"
}

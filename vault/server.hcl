api_addr = "http://vault:8200"

storage "file" {
  path = "/vault/file"
}

listener "tcp" {
  # Reachable from other Compose containers only; compose.yaml publishes no host port.
  address = "0.0.0.0:8200"
  tls_disable = 1
}

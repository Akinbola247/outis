# Running the server

One small always-on machine runs everything: the gateway, the web app and, on testnet, our copy of the pool's services. [Dockerfile](../Dockerfile) and [fly.toml](../fly.toml) describe it. Any host that runs a container with a disk and HTTPS will do. These steps use [Fly.io](https://fly.io), where it costs about $9 a month (4 shared CPUs, 1 GB of memory, 1 GB of disk, December 2026 prices).

#!/usr/bin/env bash
# ApiVersions v0 validates a Kafka response without starting a second JVM.
set -euo pipefail
exec 3<>/dev/tcp/127.0.0.1/9092
# Frame length 10, API 18, version 0, correlation ID 1, null client ID.
printf '\x00\x00\x00\x0a\x00\x12\x00\x00\x00\x00\x00\x01\xff\xff' >&3
header=$(dd bs=1 count=10 <&3 2>/dev/null | od -An -tx1 | tr -d ' \n')
[[ ${#header} -eq 20 && ${header:8} == '000000010000' ]]

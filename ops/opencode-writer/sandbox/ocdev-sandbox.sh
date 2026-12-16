# Shared properties for KOD-77 transient units only; no persistent unit.
OCDEV_PROPERTIES=(
 -p MemoryMax=3G -p MemorySwapMax=0 -p CPUQuota=200% -p TasksMax=512 -p Nice=10
 -p NoNewPrivileges=yes -p PrivateTmp=yes -p PrivateDevices=yes
 -p ProtectSystem=strict -p ReadWritePaths=/home/ocdev
 -p 'InaccessiblePaths=/srv /opt /root /etc/caddy /etc/opencode /home/opencode /home/vps-browser /run/docker.sock'
 -p RestrictSUIDSGID=yes -p ProtectKernelTunables=yes -p ProtectControlGroups=yes
 -p KillMode=control-group -p RuntimeMaxSec=1100 -p TimeoutStopSec=15
 -p MemoryAccounting=yes -p WorkingDirectory=/home/ocdev/scratch
)

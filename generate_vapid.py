"""Generate a VAPID keypair. The private key is written to a local PEM file."""
import base64
from pathlib import Path
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")

root = Path(__file__).resolve().parent
key = ec.generate_private_key(ec.SECP256R1())
private_pem = key.private_bytes(
    encoding=serialization.Encoding.PEM,
    format=serialization.PrivateFormat.PKCS8,
    encryption_algorithm=serialization.NoEncryption(),
)
(root / "vapid_private.pem").write_bytes(private_pem)
public_numbers = key.public_key().public_numbers()
public_bytes = b"\x04" + public_numbers.x.to_bytes(32, "big") + public_numbers.y.to_bytes(32, "big")
print("VAPID_PUBLIC_KEY=" + b64url(public_bytes))
print("VAPID_PRIVATE_KEY=vapid_private.pem")
print("Private key saved in vapid_private.pem. Do not share it or commit it to source control.")

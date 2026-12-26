"""Embed a streaming plan in the updater for an existing Docker save bundle."""
import argparse
import base64
import hashlib
import io
import json
import re
import shutil
import tarfile
from pathlib import Path


def api_application(archive, legacy):
    # The R3 publish output is a single layer followed by the image's home directory.
    blob = legacy["Layers"][-2]
    files = {}
    with tarfile.open(fileobj=archive.extractfile(blob), mode="r:*") as payload:
        for item in payload:
            if item.isdir() and (item.name == "app" or item.name.startswith("app/")):
                continue
            if not item.isfile() or not item.name.startswith("app/") or not item.size:
                raise ValueError(f"Unexpected API payload entry {item.name}")
            path = item.name[4:]
            if path in files or ".." in path.split("/") or any(c in path for c in "\n\\\r"):
                raise ValueError(f"Invalid API payload path {path}")
            files[path] = hashlib.file_digest(payload.extractfile(item), "sha256").hexdigest()
        runtime = payload.getmember("app/LexDesk.Api.runtimeconfig.json")
        json.load(payload.extractfile(runtime))["runtimeOptions"]
        payload.getmember("app/LexDesk.Api.dll")
    listing = "".join(f"{value}  ./{path}\n" for path, value in sorted(files.items()))
    # R3 installed the native Kerberos libraries separately from the published API.
    native = legacy["Layers"][-4]
    with tarfile.open(fileobj=archive.extractfile(native), mode="r:*") as layer:
        libs = {"/" + item.name: hashlib.file_digest(layer.extractfile(item), "sha256").hexdigest()
                for item in layer if item.isfile() and item.name.startswith("usr/lib/")}
        main = layer.getmember("usr/lib/x86_64-linux-gnu/libgssapi_krb5.so.2.2")
        if not main.size or any(".wh." in m.name for m in layer):
            raise ValueError("Unexpected native library layer")
    hashes = "".join(f"{value}  {path}\n" for path, value in sorted(libs.items()))
    return {"blob": blob, "count": len(files), "runtimeSize": runtime.size,
            "native": native, "libraries": sorted(libs), "gssSize": main.size,
            "nativeHash": hashlib.sha256(hashes.encode()).hexdigest(),
            "sha256": hashlib.sha256(listing.encode()).hexdigest()}


def service_payload(archive, legacy):
    blobs = legacy["Layers"][-2:]
    files = {}
    for blob in blobs:
        with tarfile.open(fileobj=archive.extractfile(blob), mode="r:*") as layer:
            for item in layer:
                if item.isdir():
                    continue
                if not item.isfile() or not item.size or ".wh." in item.name:
                    raise ValueError(f"Unexpected recovery payload {item.name}")
                files["/" + item.name] = hashlib.file_digest(layer.extractfile(item), "sha256").hexdigest()
    listing = "".join(f"{value}  {path}\n" for path, value in sorted(files.items()))
    return {"layers": blobs, "count": len(files), "sha256": hashlib.sha256(listing.encode()).hexdigest()}


def image_part(archive, index, descriptor, legacy, repair_api=False, recover=False):
    # Keep the OCI index entry (including attestations) and classic manifest
    # together so Docker Desktop and the classic Docker image store can load it.
    records = {"oci-layout", legacy["Config"], *legacy["Layers"]}
    for name in ("blobs", "blobs/sha256"):
        if name in archive.getnames():
            records.add(name)
    platforms = []

    def visit(node):
        path = "blobs/" + node["digest"].replace(":", "/")
        if path in records:
            return
        records.add(path)
        if "manifest" not in node["mediaType"] and "index" not in node["mediaType"]:
            return
        obj = json.load(archive.extractfile(path))
        if obj.get("config", {}).get("digest") == config:
            platforms.append(node["digest"])
        for child in obj.get("manifests", []) + obj.get("layers", []):
            visit(child)
        if "config" in obj:
            visit(obj["config"])

    config = legacy["Config"].removeprefix("blobs/").replace("/", ":")
    visit(descriptor)
    if len(platforms) != 1:
        raise ValueError("Expected a single matching platform manifest")
    ranges = []
    for record in sorted((archive.getmember(path) for path in records), key=lambda item: item.offset):
        end = record.offset_data + (record.size + 511) // 512 * 512
        if ranges and ranges[-1]["offset"] + ranges[-1]["length"] == record.offset:
            ranges[-1]["length"] = end - ranges[-1]["offset"]
        else:
            ranges.append({"offset": record.offset, "length": end - record.offset})
    # Only the two short manifest records and two end markers are synthesized.
    tail = io.BytesIO()
    with tarfile.open(fileobj=tail, mode="w", format=tarfile.USTAR_FORMAT) as dest:
        for name, contents in (("index.json", dict(index, manifests=[descriptor])), ("manifest.json", [legacy])):
            info = tarfile.TarInfo(name)
            raw = json.dumps(contents, separators=(",", ":")).encode()
            info.size = len(raw)
            dest.addfile(info, io.BytesIO(raw))
        length = dest.offset + 1024
    part = {"ranges": ranges, "index": descriptor["digest"], "config": config, "platform": platforms[0],
            "tail": base64.b64encode(tail.getvalue()[:length]).decode()}
    # The converter's compressed layers are too large for some Desktop /images/load
    # requests. BuildKit can read them as an OCI layout via its content service.
    if repair_api and legacy["RepoTags"][0].startswith("lexdesk/api:"):
        part["application"] = api_application(archive, legacy)
    if recover and legacy["RepoTags"][0].startswith(("lexdesk/web:", "lexdesk/intake-flow:")):
        part["payload"] = service_payload(archive, legacy)
    if "application" in part or "payload" in part or legacy["RepoTags"][0].startswith("lexdesk/document-converter:"):
        files = records.intersection({"oci-layout"})
        files.update(path for path in records if path.startswith("blobs/sha256/"))
        files.add("index.json")
        part["files"] = [{"name": entry.name, "offset": entry.offset_data, "length": entry.size}
                         for entry in archive if entry.name in files]
    return part


def build(bundle, output, repair_api=False, check_oa=False, recover=False):
    manifest = json.loads((bundle / "images.json").read_text(encoding="utf-8-sig"))
    parts = {}
    with (bundle / "images.tar").open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != manifest["sha256"].lower():
            raise ValueError("Archive checksum mismatch")
        source.seek(0)
        with tarfile.open(fileobj=source, mode="r:") as archive:
            index = json.load(archive.extractfile("index.json"))
            for entry in json.load(archive.extractfile("manifest.json")):
                tag, = entry["RepoTags"]
                ref, = [item for item in index["manifests"]
                        if item.get("annotations", {}).get("io.containerd.image.name", "").removeprefix("docker.io/") == tag]
                parts[tag] = image_part(archive, index, ref, entry, repair_api or check_oa or recover, recover)
    if set(parts) != {image["tag"] for image in manifest["images"]}:
        raise ValueError("Unexpected archive tags")
    template = Path(__file__).with_name("update.ps1").read_text(encoding="utf-8-sig")
    if check_oa or recover:
        # Standalone diagnostic. Include only the offline image helpers, never migration steps.
        helpers = template[template.index("function Run-Docker {"):template.index("function Import-LexDeskImage(")]
        template = Path(__file__).with_name("check-oa.ps1").read_text(encoding="utf-8-sig")
        if recover:
            checks = template[template.index("function Read-DesktopStatus("):template.index("function Show-Status(")]
            template = Path(__file__).with_name("recover-oa.ps1").read_text(encoding="utf-8-sig")
            template = template.replace("# LEXDESK_HEALTH_CHECKS", checks)
        template = template.replace("# LEXDESK_API_HELPERS", helpers)
        parts = {tag: {key: p[key] for key in ("platform", "files", "application", "payload") if key in p}
                 for tag, p in parts.items() if "application" in p or "payload" in p}
    tags = {image["tag"].split(":")[-1] for image in manifest["images"]}
    if len(tags) != 1 or not re.fullmatch(r"[0-9]{8}(?:-r[0-9]+)?", next(iter(tags))):
        raise ValueError("Expected one shared LexDesk release tag")
    version = tags.pop()
    if check_oa or recover:
        template = template.replace("20261216-r3", version).replace("20261216 R3", version)
        if version != "20261216-r3":
            template = template.replace("$verifyServices = $false # LEXDESK_SERVICE_CHECK", "$verifyServices = $true")
    else:
        template = template.replace("$version = '20261216-r3'", f"$version = '{version}'")
    marker = "$plan = $null # LEXDESK_IMAGE_PLAN"
    if template.count(marker) != 1:
        raise ValueError("Missing plan marker")
    plan = json.dumps({"sha256": manifest["sha256"], "parts": parts}, separators=(",", ":"))
    assignment = "$plan = ConvertFrom-Json -InputObject '" + plan.replace("'", "''") + "'"
    output.write_text(template.replace(marker, assignment), encoding="utf-8-sig")
    if not check_oa and not recover:
        for name in ("resume-approval.ps1", "verify-backup.ps1"):
            source = Path(__file__).with_name(name)
            target = output.with_name(name)
            if source.resolve() != target.resolve():
                shutil.copyfile(source, target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--repair-api", action="store_true",
                        help="Reinstall API files in a new directory in a separate image and test startup")
    parser.add_argument("--check-oa", action="store_true",
                        help="Build a read-only post-upgrade check with optional API-only repair")
    parser.add_argument("--recover-oa", action="store_true",
                        help="Build a service-only recovery tool for a completed R3 migration")
    args = parser.parse_args()
    build(args.bundle, args.output, args.repair_api, args.check_oa, args.recover_oa)

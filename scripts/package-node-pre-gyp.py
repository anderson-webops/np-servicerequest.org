import argparse
import importlib.util
import json
import stat
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "vendor/node-pre-gyp"
SPEC = importlib.util.spec_from_file_location("bounded_archives", ROOT / "scripts/package-nft-compat.py")
ARCHIVES = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ARCHIVES)
GRAPH_ROOTS = (".", "vendor/nft/upstream", "vendor/framework-parents/upstream", "vendor/schema-parents/upstream")


def replace_block(source, start, end, replacement):
    ARCHIVES.require(source.count(start) == 1, "Changed upstream block start requires review")
    first = source.index(start)
    last = source.index(end, first + len(start))
    return source[:first] + replacement + source[last:]


def patch_install(source):
    source = replace_block(
        source,
        "\n      let extractions = 0;",
        "    });\n  } catch",
        """
      extract({ input: dataStream }, targetDir).then((count) => {
        log.info('install', `extracted file count: ${count}`);
        callback();
      }, callback);
""",
    )
    source = replace_block(
        source,
        "      const dataStream = res.body;",
        "    })\n    .then((text)",
        """      return extract({ input: res.body }, targetDir).then((count) => `extracted file count: ${count}`);
""",
    )
    return replace_block(
        source,
        "function extract(to, onentry)",
        "function do_build",
        """function extract(source, targetDir) {
  let count = 0;
  return tar.extract({
    ...source,
    cwd: targetDir,
    strip: 1,
    onEntry(entry) {
      count += 1;
      log.info('install', `unpacking ${entry.path}`);
    }
  }).then(() => count);
}

function extract_from_local(from, targetDir, callback) {
  if (!fs.existsSync(from)) {
    return callback(new Error('Cannot find file ' + from));
  }
  log.info('Found local file to extract from ' + from);

  return extract({ file: from }, targetDir).then((count) => {
    if (count === 0) {
      return callback(new Error('There was a fatal problem while extracting the tarball'));
    }
    log.info('tarball', 'done parsing tarball');
    callback();
  }, callback);
}

""",
    )


def patch_package(source):
    source = ARCHIVES.replace_once(source, "      tar.create({", "      return tar.create({")
    return replace_block(
        source,
        "      }, files, (err2) => {",
        "  });\n}",
        """      }, files);
    }).then(() => {
      log.info('package', 'Binary staged at "' + tarball + '"');
      callback();
    }, callback);
""",
    )


def build(record):
    data = (SOURCE / "upstream" / record["archive"]).read_bytes()
    ARCHIVES.require(ARCHIVES.integrity(data) == record["integrity"], "Original archive integrity mismatch")
    files = ARCHIVES.archive_files(data)
    original = files["package/package.json"]
    metadata = json.loads(original)
    ARCHIVES.require(all(metadata[key] == record[key] for key in ("name", "version", "license")), "Original package identity mismatch")
    ARCHIVES.require(metadata["dependencies"]["tar"] == "^7.4.0", "Review changes to the parent tar contract")
    metadata["version"] = record["patchedVersion"]
    metadata["private"] = True
    metadata["engines"]["node"] = ">=22"
    metadata["dependencies"]["tar"] = record["tar"]
    files["package/package.json"] = (json.dumps(metadata, indent=2) + "\n").encode()
    for name, patch in (("install.js", patch_install), ("package.js", patch_package)):
        location = "package/lib/" + name
        files[location] = patch(files[location].decode()).encode()
    ARCHIVES.require("package/WEBOPS-COMPAT.json" not in files, "Reserved provenance member already exists")
    files["package/WEBOPS-COMPAT.json"] = (json.dumps(record, indent=2) + "\n").encode()
    return ARCHIVES.pack_files(files, executable_paths=("package/bin/node-pre-gyp",))


def check(target, data, record):
    ARCHIVES.require(stat.S_ISREG(target.lstat().st_mode) and target.read_bytes() == data, "Maintained archive does not reproduce")
    for prefix in GRAPH_ROOTS:
        packages = json.loads((ROOT / prefix / "package-lock.json").read_text())["packages"]
        parents = [entry for name, entry in packages.items() if name.endswith("/@mapbox/node-pre-gyp")]
        archives = [entry for name, entry in packages.items() if name.endswith("/tar")]
        ARCHIVES.require(len(parents) == 1 and parents[0]["version"] == record["patchedVersion"] and parents[0]["integrity"] == ARCHIVES.integrity(data), "Maintained parent lock mismatch: " + prefix)
        ARCHIVES.require(len(archives) == 1 and archives[0]["version"].startswith("8."), "Archive dependency stays on tar 8: " + prefix)
    ARCHIVES.verify_installed(ROOT / "node_modules/@mapbox/node-pre-gyp", ARCHIVES.archive_files(data))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    record = json.loads((SOURCE / "UPSTREAM.json").read_text())
    target = ROOT / "vendor" / ("mapbox-node-pre-gyp-" + record["patchedVersion"] + ".tgz")
    data = build(record)
    if args.check:
        check(target, data, record)
    else:
        ARCHIVES.require(not target.is_symlink(), "Maintained archive output must remain local")
        target.write_bytes(data)
    print("Maintained native package helper " + ("verified" if args.check else "reproduced"))


if __name__ == "__main__":
    main()

use std::{env, fs, path::PathBuf, process::Command};

fn main() {
    // Single source of truth for templates, board defaults and display labels.
    for file in [
        "../../packages/contracts/index.ts",
        "../../packages/contracts/team.ts",
        "../server/workflow.ts",
        "../server/english.ts",
        "../server/scenario.ts",
        "../../examples/order-flow.json",
    ] {
        println!("cargo:rerun-if-changed={file}");
    }
    let output = Command::new("node").args([
        "--experimental-strip-types", "--input-type=module", "--eval",
        "import {defaultTeam,legacyTeamNames} from '../../packages/contracts/team.ts'; import {templates} from '../server/workflow.ts'; import {presets,workflows} from '../../packages/contracts/index.ts'; import {english} from '../server/english.ts'; process.stdout.write(JSON.stringify({templates,presets,workflows,defaultTeam,legacyTeamNames,english}))"
    ]).output().expect("Node 24 is required when compiling");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("contracts.json"),
        output.stdout,
    )
    .unwrap();
}

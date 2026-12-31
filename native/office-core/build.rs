use std::env;
use std::path::Path;

fn main() {
    println!("cargo:rerun-if-env-changed=ZSTD_LIB_DIR");

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "macos" && env::var_os("CARGO_FEATURE_WATCH").is_some() {
        println!("cargo:rustc-link-lib=framework=CoreServices");
        println!("cargo:rustc-link-lib=framework=CoreFoundation");
    }

    if env::var_os("CARGO_FEATURE_SQLITE").is_some() {
        println!("cargo:rustc-link-lib=sqlite3");
    }

    if env::var_os("CARGO_FEATURE_GZIP").is_some() {
        println!("cargo:rustc-link-lib=z");
    }

    if env::var_os("CARGO_FEATURE_ZSTD").is_some() {
        let candidates = [
            env::var("ZSTD_LIB_DIR").ok(),
            Some("/opt/homebrew/opt/zstd/lib".to_string()),
            Some("/usr/local/opt/zstd/lib".to_string()),
            Some("/usr/local/lib".to_string()),
            Some("/usr/lib".to_string()),
        ];
        let found = candidates
            .into_iter()
            .flatten()
            .find(|dir| Path::new(dir).join("libzstd.a").is_file());
        match found {
            Some(dir) => {
                println!("cargo:rustc-link-search=native={dir}");
                println!("cargo:rustc-link-lib=static=zstd");
            }
            None => panic!("libzstd.a not found; set ZSTD_LIB_DIR to its directory"),
        }
    }
}

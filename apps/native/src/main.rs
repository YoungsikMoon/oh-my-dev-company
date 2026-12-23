use std::process::ExitCode;
#[tokio::main(worker_threads = 2)]
async fn main() -> ExitCode {
    let demo = match std::env::args().skip(1).collect::<Vec<_>>().as_slice() {
        [] => false,
        [flag] if flag == "--demo" => true,
        _ => {
            eprintln!("사용법: oh-my-dev-company [--demo]");
            return ExitCode::FAILURE;
        }
    };
    let running = match oh_my_dev_company::start(demo).await {
        Ok(server) => server,
        Err(err) => {
            eprintln!("대표실 실행 실패 · {err}");
            return ExitCode::FAILURE;
        }
    };
    println!("{}", running.url);
    if demo {
        println!("테스트 모드 · 임시 데이터로 모의 실행하며 Codex를 호출하지 않습니다.");
        let (tx, rx) = tokio::sync::oneshot::channel();
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
            let _ = tx.send(());
        });
        tokio::select! {_=rx=>{},_=tokio::signal::ctrl_c()=>{}}
    } else {
        println!(
            "Codex 실행 · 개발은 격리된 공간에서 진행합니다. 원본 반영은 대표 승인이 필요합니다. Ctrl+C로 종료합니다."
        );
        let _ = tokio::signal::ctrl_c().await;
    }
    running.shutdown().await;
    ExitCode::SUCCESS
}

import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = GameController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}

final class GameController: UIViewController, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private var lastHaptic = Date.distantPast
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 11/255, green: 25/255, blue: 22/255, alpha: 1)
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        configuration.userContentController.add(self, name: "tdmShare")
        configuration.userContentController.add(self, name: "tdmHaptic")
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([webView.leadingAnchor.constraint(equalTo: guide.leadingAnchor), webView.trailingAnchor.constraint(equalTo: guide.trailingAnchor), webView.topAnchor.constraint(equalTo: guide.topAnchor), webView.bottomAnchor.constraint(equalTo: guide.bottomAnchor)])
        guard let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Web") else {
            let label = UILabel(); label.text = "Game resources missing"; label.textColor = .white; label.sizeToFit(); label.center = view.center; view.addSubview(label); return
        }
        webView.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        decisionHandler(url.isFileURL || url.scheme == "about" || url.scheme == "blob" ? .allow : .cancel)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.webView === webView, webView.url?.isFileURL == true else { return }
        if message.name == "tdmHaptic" {
            guard Date().timeIntervalSince(lastHaptic) > 0.07 else { return }
            lastHaptic = Date(); UIImpactFeedbackGenerator(style: .light).impactOccurred(); return
        }
        guard message.name == "tdmShare", let payload = message.body as? [String: Any], let kind = payload["kind"] as? String else { return }
        if kind == "text", let text = payload["text"] as? String, text.count < 10000 { share([text]); return }
        guard kind == "file", let rawName = payload["name"] as? String, let base64 = payload["base64"] as? String,
              base64.utf8.count <= 45_000_000, let bytes = Data(base64Encoded: base64), bytes.count <= 32*1024*1024 else { showError(); return }
        let name = URL(fileURLWithPath: rawName).lastPathComponent
        guard !name.isEmpty, name != ".", name != "..", name.count <= 240, ["json","mp4","webm"].contains(URL(fileURLWithPath: name).pathExtension.lowercased()) else { showError(); return }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: nil)
            let file = folder.appendingPathComponent(name); try bytes.write(to: file, options: .atomic)
            share([file], cleanup: folder)
        } catch { try? FileManager.default.removeItem(at: folder); showError() }
    }
    private func share(_ items: [Any], cleanup: URL? = nil) {
        guard presentedViewController == nil else { if let cleanup { try? FileManager.default.removeItem(at: cleanup) }; return }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        vc.popoverPresentationController?.sourceView = view
        vc.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        vc.completionWithItemsHandler = { _, _, _, _ in if let cleanup { try? FileManager.default.removeItem(at: cleanup) } }
        present(vc, animated: true)
    }
    private func showError() {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: "Share / 共有", message: "Unable to share this file. / ファイルを共有できません。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default)); present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard presentedViewController == nil else { completionHandler(); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() }); present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard presentedViewController == nil else { completionHandler(false); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) }); alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) }); present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard presentedViewController == nil else { completionHandler(nil); return }
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }; alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) }); alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(alert.textFields?.first?.text) }); present(alert, animated: true)
    }
}

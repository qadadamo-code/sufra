// سُفرة — برنامج سطح المكتب (ويندوز وماك).
// نافذة واحدة بتفتح النظام المنشور (`APP_URL`) من شاشة الشعار المحلية (desktop-shell)، فأي تحديث على الموقع
// بيوصل البرنامج من غير إعادة تنصيب. صفحات النظام وتسجيل الدخول (Supabase) بتفضل جوه النافذة، وأي رابط تاني
// (واتساب، ملف، إيميل، خريطة) بيتفتح في المتصفح. روابط `sufra://…` بتفتح الصفحة نفسها جوه البرنامج،
// ولو البرنامج مفتوح بالفعل بتروح للنافذة الموجودة (single-instance) بدل ما تفتح نسخة تانية.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

const HOST: &str = "sufra-planet-crm.vercel.app";
const APP_URL: &str = "https://sufra-planet-crm.vercel.app/app/";
const WIN: &str = "main";

/// hosts that open inside the window — everything else goes to the default browser
fn stays_inside(url: &Url) -> bool {
    match url.scheme() {
        "about" | "blob" | "data" | "tauri" => return true,
        "http" | "https" => {}
        _ => return false, // mailto: · tel: · whatsapp: · sufra: (handled by the deep-link plugin)
    }
    let host = url.host_str().unwrap_or("");
    host == HOST
        || host == "tauri.localhost" // the local splash on Windows
        || host.ends_with(".supabase.co")
        || host == "accounts.google.com"
        || host == "localhost"
}

/// `sufra://orders/12?x=1` or `https://HOST/app/orders/12` → the page inside the live app; anything else → None
fn app_url_for(link: &str) -> Option<Url> {
    let u = Url::parse(link.trim()).ok()?;
    match u.scheme() {
        "sufra" => {
            let mut path = u.host_str().unwrap_or("").to_string();
            let rest = u.path().trim_start_matches('/');
            if !rest.is_empty() {
                if !path.is_empty() {
                    path.push('/');
                }
                path.push_str(rest);
            }
            let path = path.strip_prefix("app/").unwrap_or(&path).to_string();
            let path = if path == "app" { String::new() } else { path };
            let clean: String = path.chars().filter(|c| c.is_ascii_alphanumeric() || "-_./".contains(*c)).collect();
            let base = Url::parse(APP_URL).ok()?;
            let mut out = base.join(&clean).ok()?;
            if !out.path().starts_with("/app/") {
                out = base; // "../" never leaves the app
            }
            out.set_query(u.query());
            out.set_fragment(u.fragment());
            Some(out)
        }
        "https" if u.host_str() == Some(HOST) && (u.path() == "/app" || u.path().starts_with("/app/")) => Some(u),
        _ => None,
    }
}

fn open_link(app: &AppHandle, link: &str) {
    if let (Some(url), Some(win)) = (app_url_for(link), app.get_webview_window(WIN)) {
        let _ = win.navigate(url);
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        // a second launch (double click, or a sufra:// link on Windows/Linux) goes to the open window
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            for a in argv.iter().skip(1) {
                open_link(app, a);
            }
            if let Some(win) = app.get_webview_window(WIN) {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let nav = app.handle().clone();
            let popup = app.handle().clone();
            WebviewWindowBuilder::new(app, WIN, WebviewUrl::App("index.html".into()))
                .title("سُفرة")
                .inner_size(1440.0, 960.0)
                .min_inner_size(960.0, 640.0)
                .resizable(true)
                .on_navigation(move |url| {
                    if stays_inside(url) {
                        return true;
                    }
                    let _ = nav.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .on_new_window(move |url, _features| {
                    // printing previews and Google sign-in may open a popup inside; the rest opens in the browser
                    if url.host_str() == Some("accounts.google.com") {
                        return NewWindowResponse::Allow;
                    }
                    let _ = popup.opener().open_url(url.as_str(), None::<&str>);
                    NewWindowResponse::Deny
                })
                .build()?;

            #[cfg(any(windows, target_os = "linux"))]
            {
                let _ = app.deep_link().register_all();
            }
            let links = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for u in event.urls() {
                    open_link(&links, u.as_str());
                }
            });
            // started by a link (macOS cold start)
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for u in urls {
                    open_link(app.handle(), u.as_str());
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run the Sufra desktop app");
}

#[cfg(test)]
mod tests {
    use super::*;
    fn u(s: &str) -> Url {
        s.parse().unwrap()
    }

    #[test]
    fn the_system_and_sign_in_stay_inside() {
        assert!(stays_inside(&u("https://sufra-planet-crm.vercel.app/app/pos")));
        assert!(stays_inside(&u("https://abc.supabase.co/auth/v1/authorize")));
        assert!(stays_inside(&u("http://tauri.localhost/index.html")));
        assert!(!stays_inside(&u("https://wa.me/201000000000")));
        assert!(!stays_inside(&u("https://sufra-planet-crm.vercel.app.evil.example/")));
        assert!(!stays_inside(&u("mailto:owner@example.com")));
    }

    #[test]
    fn deep_links_map_into_the_app() {
        assert_eq!(app_url_for("sufra://orders/12").unwrap().as_str(), "https://sufra-planet-crm.vercel.app/app/orders/12");
        assert_eq!(app_url_for("sufra://approvals?id=7&act=approve").unwrap().as_str(), "https://sufra-planet-crm.vercel.app/app/approvals?id=7&act=approve");
        assert_eq!(app_url_for("sufra://app/menu/scan").unwrap().as_str(), "https://sufra-planet-crm.vercel.app/app/menu/scan");
        assert_eq!(app_url_for("sufra://").unwrap().as_str(), APP_URL);
        assert_eq!(app_url_for("https://sufra-planet-crm.vercel.app/app/kitchen").unwrap().as_str(), "https://sufra-planet-crm.vercel.app/app/kitchen");
        assert!(app_url_for("https://evil.example/app/x").is_none());
        assert!(app_url_for("javascript:alert(1)").is_none());
        // no escaping the /app/ base
        assert!(app_url_for("sufra://..%2F..%2Fapi/x").unwrap().as_str().starts_with(APP_URL));
        assert!(app_url_for("sufra://x/../../../api/secret").unwrap().as_str().starts_with(APP_URL));
    }
}

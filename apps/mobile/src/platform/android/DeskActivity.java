package app.lesdesk.oa.preview;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.security.NetworkSecurityPolicy;
import android.text.InputType;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.Collections;
import java.util.Locale;
import java.util.UUID;

public final class DeskActivity extends Activity {
    private static final int PICK_FILE = 1, SAVE_FILE = 2, TAKE_PHOTO = 3;
    private static final int PHOTO_GRANT = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final String HOME_ASSET = "ui/index.html";
    private WebView web;
    private volatile String server;
    private ValueCallback<Uri[]> fileCallback;
    private Uri photo;
    private String attachmentId;
    private String attachmentLoan;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        server = getPreferences(MODE_PRIVATE).getString("server", "");
        if (!server.isEmpty()) {
            try { server = allowedAddress(server); }
            catch (Exception invalid) { server = ""; }
        }
        if (server.isEmpty()) {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(getAssets().open("server.txt"), "UTF-8"))) {
                server = allowedAddress(reader.readLine());
            } catch (Exception ignored) { server = ""; }
        }
        if (state != null) {
            attachmentId = state.getString("attachment");
            attachmentLoan = state.getString("loan");
            photo = state.getParcelable("cameraOutput");
        }
        PhotoProvider.clearExpired(this);
        FrameLayout frame = new FrameLayout(this);
        setContentView(frame);
        // Match the native status bar to the active screen, including Android 15's edge-to-edge mode.
        android.graphics.drawable.ColorDrawable status = new android.graphics.drawable.ColorDrawable(0xffffffff);
        if (Build.VERSION.SDK_INT >= 35) {
            frame.getOverlay().add(status);
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                status.setBounds(0, 0, view.getWidth(), bars.top);
                return insets;
            });
            frame.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) ->
                status.setBounds(0, 0, right - left, view.getPaddingTop()));
        }
        setBars(frame, status, false, false);
        web = new WebView(this);
        frame.addView(web);
        WebSettings settings = web.getSettings();
        // useDisplay reads CSS medium for the shared type scale. Avoid applying fontScale twice.
        settings.setTextZoom(100);
        settings.setDefaultFontSize(Math.round(16 * getResources().getConfiguration().fontScale));
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if ("data".equals(uri.getScheme()) || "blob".equals(uri.getScheme())) return null;
                if (!sameOrigin(uri)) return denied();
                String path = uri.getPath();
                if (path == null || path.contains("..") || path.contains("\\")) return denied();
                // Keep API requests (including cookies, uploads and CSRF) on their real server origin.
                if (path.startsWith("/api/") && !req.isForMainFrame()) return null;
                if (!"GET".equals(req.getMethod())) return denied();
                String asset;
                if (req.isForMainFrame() && "/".equals(path)) asset = HOME_ASSET;
                else if (path.startsWith("/assets/") || path.startsWith("/static/")) asset = "ui" + path;
                else return denied();
                try {
                    return new WebResourceResponse(mime(asset), null, 200, "OK", Collections.emptyMap(),
                        getApplicationContext().getAssets().open(asset));
                } catch (IOException missing) { return denied(); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (req.isForMainFrame() && sameOrigin(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) {
                    if ("lesdesk".equals(uri.getScheme()) && "settings".equals(uri.getHost())) editServer();
                    else if ("lesdesk".equals(uri.getScheme()) && "bars".equals(uri.getHost())) {
                        setBars(frame, status, "/navy".equals(uri.getPath()), "1".equals(uri.getQueryParameter("dark")));
                    }
                    else if ("lesdesk".equals(uri.getScheme()) && "attachment".equals(uri.getHost())) saveAttachment(uri);
                    else if ("tel".equals(uri.getScheme()) && req.hasGesture()) {
                        try { startActivity(new Intent(Intent.ACTION_DIAL, uri)); }
                        catch (ActivityNotFoundException e) { toast("手机上没有拨号应用"); }
                    }
                }
                return !(sameOrigin(uri) && "/".equals(uri.getPath()));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) { callback.onReceiveValue(null); return true; }
                fileCallback = callback;
                if (params.isCaptureEnabled()) {
                    takePhoto();
                    return true;
                }
                try {
                    Intent picker = params.createIntent();
                    if (Intent.ACTION_GET_CONTENT.equals(picker.getAction())) {
                        // A document URI stays readable while WebView streams uploads and retries.
                        picker.setAction(Intent.ACTION_OPEN_DOCUMENT);
                        picker.addCategory(Intent.CATEGORY_OPENABLE);
                    }
                    startActivityForResult(picker, PICK_FILE);
                }
                catch (ActivityNotFoundException | SecurityException e) { finishPick(null); toast("无法打开文件选择器"); }
                return true;
            }
        });
        if (server.isEmpty()) editServer(); else openHome();
    }

    // Grant one pre-created cache file to the camera. Never expose the rest of the cache or photo library.
    public static final class PhotoProvider extends ContentProvider {
        private static final String AUTHORITY = "app.lesdesk.oa.preview.photo";
        private static File directory(android.content.Context context) {
            return new File(context.getCacheDir(), "captures");
        }
        static File file(android.content.Context context, Uri uri) {
            String name = uri.getLastPathSegment();
            if (!AUTHORITY.equals(uri.getAuthority()) || name == null || !name.matches("[a-f0-9-]{36}\\.jpg")
                    || !("/" + name).equals(uri.getPath())) throw new SecurityException("Invalid capture URI");
            return new File(directory(context), name);
        }
        static Uri create(android.content.Context context) throws IOException {
            File dir = directory(context);
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
            Uri uri = Uri.parse("content://" + AUTHORITY + "/" + UUID.randomUUID() + ".jpg");
            if (!file(context, uri).createNewFile()) throw new IOException();
            return uri;
        }
        static void clearExpired(android.content.Context context) {
            File[] captures = directory(context).listFiles();
            if (captures != null) for (File item : captures)
                if (item.lastModified() < System.currentTimeMillis() - 86400000L) item.delete();
        }
        @Override public boolean onCreate() { return true; }
        @Override public String getType(Uri uri) { file(getContext(), uri); return "image/jpeg"; }
        @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            File target = file(getContext(), uri);
            if (!target.isFile()) throw new FileNotFoundException();
            return ParcelFileDescriptor.open(target, ParcelFileDescriptor.parseMode(mode) & ~ParcelFileDescriptor.MODE_CREATE);
        }
        @Override public Cursor query(Uri uri, String[] projection, String where, String[] args, String order) {
            File target = file(getContext(), uri);
            if (projection == null) projection = new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
            MatrixCursor cursor = new MatrixCursor(projection);
            if (target.isFile()) {
                MatrixCursor.RowBuilder row = cursor.newRow();
                for (String column : projection) {
                    if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(target.getName());
                    else if (OpenableColumns.SIZE.equals(column)) row.add(target.length());
                    else row.add(null);
                }
            }
            return cursor;
        }
        @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
        @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    }

    private void finishPick(Uri[] files) {
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        if (callback != null) callback.onReceiveValue(files);
    }
    private void takePhoto() {
        try {
            photo = PhotoProvider.create(this);
            Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            camera.putExtra(MediaStore.EXTRA_OUTPUT, photo);
            camera.setClipData(ClipData.newRawUri("photo", photo));
            camera.addFlags(PHOTO_GRANT);
            startActivityForResult(camera, TAKE_PHOTO);
        } catch (IOException | ActivityNotFoundException | SecurityException e) {
            finishPhoto(false);
            toast("无法打开相机，请检查相机是否可用，或从相册选择");
        }
    }
    private void finishPhoto(boolean success) {
        Uri output = photo;
        photo = null;
        if (output != null) {
            revokeUriPermission(output, PHOTO_GRANT);
            File file = PhotoProvider.file(this, output);
            if (success && fileCallback != null) {
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(file.getPath(), bounds);
                if (bounds.outWidth > 0 && bounds.outHeight > 0) {
                    finishPick(new Uri[]{output});
                    return;
                }
                toast("未取得照片，请重新拍摄");
            }
            file.delete();
        }
        finishPick(null);
    }

    private void setBars(FrameLayout frame, android.graphics.drawable.ColorDrawable status, boolean navy, boolean dark) {
        int surface = dark ? 0xff101b2b : 0xffffffff;
        int top = navy ? (dark ? 0xff0d284c : 0xff0b2346) : surface;
        frame.setBackgroundColor(surface);
        if (Build.VERSION.SDK_INT >= 35) {
            status.setColor(top);
            android.view.WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                int upper = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
                int lower = android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance((dark || navy ? 0 : upper) | (dark ? 0 : lower), upper | lower);
            }
        } else {
            getWindow().setStatusBarColor(top);
            getWindow().setNavigationBarColor(surface);
            getWindow().getDecorView().setSystemUiVisibility(
                (dark || navy ? 0 : android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) |
                (dark ? 0 : android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR));
        }
    }

    private void openHome() {
        // Supply the main document directly. Its HTTP(S) origin keeps relative API
        // requests and session cookies on the configured OA server.
        String origin = server + "/";
        try (InputStreamReader reader = new InputStreamReader(getApplicationContext().getAssets().open(HOME_ASSET), "UTF-8")) {
            char[] buffer = new char[4096];
            StringBuilder html = new StringBuilder();
            int count;
            while ((count = reader.read(buffer)) != -1) html.append(buffer, 0, count);
            web.loadDataWithBaseURL(origin, html.toString(), "text/html", null, origin);
        } catch (IOException missing) {
            new AlertDialog.Builder(this).setTitle("无法读取安装包内的首页")
                .setMessage("请重新安装 LesDesk 客户版。").setPositiveButton("关闭", (dialog, which) -> finish()).show();
        }
    }

    private boolean sameOrigin(Uri uri) {
        return uri != null && server.equals(uri.getScheme() + "://" + uri.getEncodedAuthority());
    }

    private static String allowedAddress(String input) throws Exception {
        String address = normalize(input);
        if (address.startsWith("http://") && !NetworkSecurityPolicy.getInstance()
                .isCleartextTrafficPermitted(new URI(address).getHost())) {
            throw new IllegalArgumentException("此安装包请填写 HTTPS 地址");
        }
        return address;
    }

    static String normalize(String input) throws Exception {
        String text = input == null ? "" : input.trim();
        if (!text.contains("://")) text = "https://" + text;
        URI uri = new URI(text).parseServerAuthority();
        String host = uri.getHost(), scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        if (host == null || uri.getUserInfo() != null || uri.getQuery() != null
            || !(uri.getPath().isEmpty() || "/".equals(uri.getPath())) || uri.getPort() > 65535 || uri.getPort() == 0)
            throw new IllegalArgumentException();
        if (!"https".equals(scheme) && !("http".equals(scheme) && localAddress(host))) throw new IllegalArgumentException();
        int port = uri.getPort();
        if (port == ("https".equals(scheme) ? 443 : 80)) port = -1;
        return new URI(scheme, null, host.toLowerCase(Locale.ROOT), port, null, null, null).toASCIIString();
    }

    private static boolean localAddress(String host) {
        if ("localhost".equalsIgnoreCase(host)) return true;
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) return false;
        int[] ip = new int[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}")) return false;
            ip[i] = Integer.parseInt(parts[i]);
            if (ip[i] > 255) return false;
        }
        return ip[0] == 10 || ip[0] == 127 || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31)
            || (ip[0] == 192 && ip[1] == 168);
    }

    private void editServer() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setSingleLine();
        input.setHint("https://192.168.1.50:5178");
        input.setText(server);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("OA 服务器地址").setView(input)
            .setMessage("连上律所 Wi-Fi，填写电脑平时登录 OA 使用的地址，保留端口号。")
            .setPositiveButton("连接", null).setNegativeButton("取消", null).create();
        dialog.setOnDismissListener(d -> { if (server.isEmpty()) finish(); });
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            try {
                server = allowedAddress(input.getText().toString());
                getPreferences(MODE_PRIVATE).edit().putString("server", server).apply();
                dialog.dismiss();
                openHome();
            } catch (Exception e) { input.setError("请核对协议、服务器地址和端口，例如 https://192.168.1.50:5178"); }
        }));
        dialog.show();
    }

    private static String mime(String path) {
        if (path.endsWith(".js")) return "application/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".jpg")) return "image/jpeg";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }
    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void saveAttachment(Uri uri) {
        String id = uri.getLastPathSegment();
        if (id == null || !id.matches("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) return;
        String loan = uri.getQueryParameter("loan");
        if (loan != null && !loan.matches("[A-Za-z0-9_-]{1,128}")) return;
        attachmentLoan = loan;
        attachmentId = id;
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, uri.getQueryParameter("name"));
        try { startActivityForResult(create, SAVE_FILE); }
        catch (ActivityNotFoundException e) { attachmentId = null; toast("请安装系统文件选择器"); }
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("attachment", attachmentId);
        state.putString("loan", attachmentLoan);
        state.putParcelable("cameraOutput", photo);
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == TAKE_PHOTO) {
            finishPhoto(result == RESULT_OK);
        } else if (request == PICK_FILE && fileCallback != null) {
            Uri[] picked = WebChromeClient.FileChooserParams.parseResult(result, data);
            if (picked != null) {
                for (Uri item : picked) {
                    if (item == null || !"content".equals(item.getScheme())) { picked = null; break; }
                }
            }
            finishPick(picked);
        } else if (request == SAVE_FILE && attachmentId != null) {
            String path = attachmentLoan == null ? "/api/oa/attachments/" : "/api/oa/archives/loans/" + Uri.encode(attachmentLoan) + "/files/";
            String url = server + path + attachmentId;
            attachmentLoan = null;
            attachmentId = null;
            if (result == RESULT_OK && data != null && data.getData() != null)
                download(url, data.getData(), CookieManager.getInstance().getCookie(url));
        }
    }
    private void download(String url, Uri destination, String cookie) {
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(60000);
                if (cookie != null) connection.setRequestProperty("Cookie", cookie);
                if (connection.getResponseCode() != 200) throw new IOException();
                try (InputStream input = connection.getInputStream(); OutputStream output = getContentResolver().openOutputStream(destination, "wt")) {
                    if (output == null) throw new IOException();
                    byte[] bytes = new byte[32768];
                    int count;
                    while ((count = input.read(bytes)) != -1) output.write(bytes, 0, count);
                }
                runOnUiThread(() -> toast("附件已保存"));
            } catch (Exception e) { runOnUiThread(() -> toast("附件保存失败，请检查网络和权限")); }
            finally { if (connection != null) connection.disconnect(); }
        }).start();
    }
    @Override public void onBackPressed() {
        web.evaluateJavascript("!window.dispatchEvent(new Event('lesdesk-back',{cancelable:true}))", consumed -> {
            if (!"true".equals(consumed)) super.onBackPressed();
        });
    }
    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_SHORT).show(); }
}

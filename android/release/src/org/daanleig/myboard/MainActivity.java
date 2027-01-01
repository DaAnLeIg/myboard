package org.daanleig.myboard;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;

public final class MainActivity extends Activity {
    private static final String ORIGIN="https://myboard-fawn.vercel.app";
    private static final int PICK=11, SAVE=12, MAX_BYTES=32*1024*1024;
    private WebView web;
    private ValueCallback<Uri[]> picker;
    private byte[] pendingSave;
    private WebMessagePort downloadPort;
    private int transferGeneration;

    private boolean trusted(Uri u) {
        return u!=null && "https".equals(u.getScheme()) &&
                "myboard-fawn.vercel.app".equalsIgnoreCase(u.getHost()) &&
                (u.getPort()==-1 || u.getPort()==443) && u.getUserInfo()==null;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web=new WebView(this);
        web.setOnApplyWindowInsetsListener((v,insets)->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.graphics.Insets safe=insets.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            }
            return insets;
        });
        setContentView(web);
        if(android.os.Build.VERSION.SDK_INT>=33){
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,()->{
                if(web.canGoBack())web.goBack();else finish();
            });
        }
        WebSettings settings=web.getSettings();
        settings.setUserAgentString(settings.getUserAgentString()+" MyBoardAndroid/1.0");
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){
                if(!req.isForMainFrame())return false;
                Uri uri=req.getUrl();
                if(trusted(uri))return false;
                if("myboard-share".equals(uri.getScheme()) && "invite".equals(uri.getHost())){
                    if(view.getUrl()!=null && trusted(Uri.parse(view.getUrl())) && uri.isHierarchical()){
                        String channel=uri.getQueryParameter("channel"), link=uri.getQueryParameter("link");
                        if(link!=null && link.matches("https://myboard-fawn[.]vercel[.]app/room/[a-f0-9-]{36}#inviteToken=[a-f0-9]{64}"))
                            composeInvite(channel,link);
                    }
                    return true;
                }
                if(req.hasGesture() && ("https".equals(uri.getScheme()) || "mailto".equals(uri.getScheme()))) {
                    try {startActivity(new Intent(Intent.ACTION_VIEW,uri));}catch(Exception e){notice("Link unavailable");}
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){
                if(picker!=null)picker.onReceiveValue(null);
                picker=callback;
                try{startActivityForResult(params.createIntent(),PICK);}catch(Exception e){picker.onReceiveValue(null);picker=null;notice("File picker unavailable");}
                return true;
            }
        });
        web.setDownloadListener((url,ua,disposition,mime,length)->{
            if(!trusted(Uri.parse(web.getUrl())))return;
            if(url.startsWith("blob:"+ORIGIN+"/") || url.startsWith("data:")) {
                exportBlob(url,URLUtil.guessFileName(url,disposition,mime),mime);
            } else if(trusted(Uri.parse(url))) {
                try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}catch(Exception e){notice("Download unavailable");}
            } else notice("External download blocked");
        });
        if(state==null)web.loadUrl(ORIGIN+"/");
        else if(web.restoreState(state)==null)web.loadUrl(ORIGIN+"/");
    }

    private void composeInvite(String channel,String link){
        Intent send=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,link);
        String pkg="facebook".equals(channel)?"com.facebook.orca":"whatsapp".equals(channel)?"com.whatsapp":
            "telegram".equals(channel)?"org.telegram.messenger":"instagram".equals(channel)?"com.instagram.android":null;
        try{
            if("email".equals(channel)){
                startActivity(new Intent(Intent.ACTION_SENDTO,Uri.parse("mailto:?subject=MyBoard&body="+Uri.encode(link))));
                return;
            }
            if(pkg!=null){startActivity(new Intent(send).setPackage(pkg));return;}
        }catch(android.content.ActivityNotFoundException unavailable){ /* offer the system chooser */ }
        try{startActivity(Intent.createChooser(send,"MyBoard"));}catch(Exception error){notice("Copy the invitation link from MyBoard");}
    }
    private void notice(String s){Toast.makeText(this,s,Toast.LENGTH_SHORT).show();}
    private void closeDownload(){
        if(downloadPort!=null){downloadPort.close();downloadPort=null;}
    }
    private void exportBlob(String url,String name,String mime){
        if(pendingSave!=null || downloadPort!=null){notice("A download is already in progress");return;}
        if(!trusted(Uri.parse(web.getUrl())))return;
        final int generation=++transferGeneration;
        final WebMessagePort[] ports=web.createWebMessageChannel();
        downloadPort=ports[0];
        final ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        downloadPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort port,WebMessage message){
                if(generation!=transferGeneration || port!=downloadPort)return;
                if(!trusted(Uri.parse(web.getUrl()))){closeDownload();return;}
                String data=message.getData();
                if("END".equals(data)){
                    pendingSave=bytes.toByteArray();closeDownload();
                    Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    save.addCategory(Intent.CATEGORY_OPENABLE);
                    save.setType(mime==null||mime.isEmpty()?"application/octet-stream":mime);
                    save.putExtra(Intent.EXTRA_TITLE,name==null?"MyBoard":name.replaceAll("[/\\\\]","_"));
                    try{startActivityForResult(save,SAVE);}catch(Exception e){pendingSave=null;notice("Save unavailable");}
                    return;
                }
                try{
                    if(data==null||!data.startsWith("CHUNK:")||data.length()>100000)throw new IllegalArgumentException();
                    byte[] part=Base64.decode(data.substring(6),Base64.DEFAULT);
                    if(bytes.size()+part.length>MAX_BYTES)throw new IllegalArgumentException();
                    bytes.write(part,0,part.length);
                }catch(Exception e){closeDownload();notice("Export failed or exceeds 32 MB");}
            }
        });
        // Port is transferred only to the exact, trusted main-frame origin.
        String script="(function(){const f=e=>{if(e.data!=='myboard-export'||!e.ports[0])return;window.removeEventListener('message',f);const p=e.ports[0];(async()=>{try{const r=await fetch("+JSONObject.quote(url)+");const b=await r.blob();if(b.size>"+MAX_BYTES+")throw Error();for(let i=0;i<b.size;i+=49152){const a=new Uint8Array(await b.slice(i,i+49152).arrayBuffer());let s='';for(let j=0;j<a.length;j++)s+=String.fromCharCode(a[j]);p.postMessage('CHUNK:'+btoa(s));}p.postMessage('END');}catch(_){p.postMessage('ERROR');}})();};window.addEventListener('message',f);})();";
        web.evaluateJavascript(script,ignored->{
            if(generation==transferGeneration && downloadPort!=null && trusted(Uri.parse(web.getUrl())))
                web.postWebMessage(new WebMessage("myboard-export",new WebMessagePort[]{ports[1]}),Uri.parse(ORIGIN));
            else{ports[1].close();closeDownload();}
        });
        web.postDelayed(()->{if(generation==transferGeneration&&downloadPort!=null){closeDownload();notice("Export timed out");}},60000);
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==PICK&&picker!=null){ValueCallback<Uri[]> cb=picker;picker=null;cb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));}
        if(request==SAVE){
            byte[] bytes=pendingSave;pendingSave=null;
            if(result==RESULT_OK&&data!=null&&data.getData()!=null&&bytes!=null){
                Uri uri=data.getData();
                new Thread(()->{
                    try(OutputStream stream=getContentResolver().openOutputStream(uri,"w")){
                        if(stream==null)throw new IllegalStateException();
                        stream.write(bytes);runOnUiThread(()->notice("Saved"));
                    }catch(Exception e){runOnUiThread(()->notice("Save failed"));}
                }).start();
            }
        }
    }
    @Override protected void onSaveInstanceState(Bundle state){super.onSaveInstanceState(state);web.saveState(state);}
    @Override public void onBackPressed(){if(web.canGoBack())web.goBack();else super.onBackPressed();}
    @Override protected void onDestroy(){
        closeDownload();
        if(picker!=null){picker.onReceiveValue(null);picker=null;}
        web.destroy();super.onDestroy();
    }
}

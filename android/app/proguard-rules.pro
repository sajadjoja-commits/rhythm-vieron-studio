# VIERON ProGuard rules.
#
# Release builds currently run without minification, but these rules must be in
# place before it is ever enabled: the WebView reaches VireonBridge through
# reflection and the Capacitor WebView clients are subclassed.

-keepclassmembers class com.vireon.ai.VireonBridge {
    public *;
}

-keepclassmembers class * extends android.webkit.WebViewClient {
    public void *(...);
}

-keepclassmembers class * extends android.webkit.WebChromeClient {
    public void *(...);
}

-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

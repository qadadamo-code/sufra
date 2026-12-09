package com.westeros.station;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.widget.*;

/** One screen: status, a button to open Westeros for linking, and the battery setting. */
public class MainActivity extends Activity {
    static final String SITE = "https://sufra-planet-crm.vercel.app/app/";
    private final Handler h = new Handler();
    private TextView status, log;
    private Button battery;
    private final int gold = Color.rgb(201, 162, 74);

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
        StationService.start(this);
        int pad = dp(18);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(pad, pad * 2, pad, pad);
        root.setBackgroundColor(Color.rgb(12, 12, 12));
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        TextView title = text("محطة طباعة وستروس", 24, gold);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        root.addView(title);
        status = text("", 17, Color.WHITE);
        status.setPadding(0, dp(14), 0, dp(14));
        root.addView(status);
        Button open = button("افتح وستروس (للربط)");
        open.setOnClickListener(v -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(SITE + "pos"))));
        root.addView(open);
        battery = button("اسمح للمحطة تشتغل في الخلفية (البطارية)");
        battery.setOnClickListener(v -> askBattery());
        root.addView(battery);
        TextView help = text("بعد الربط تقدر تقفل الشاشة دي وكروم. المحطة بتفضل شغالة في الخلفية وبتشتغل لوحدها مع تشغيل الجهاز. سيب الجهاز على الشاحن.", 14, Color.rgb(170, 170, 170));
        help.setPadding(0, dp(14), 0, dp(10));
        root.addView(help);
        log = text("", 12, Color.rgb(140, 140, 140));
        ScrollView sv = new ScrollView(this);
        sv.addView(log);
        root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        tick();
    }

    private void tick() {
        Station st = Station.get(this);
        boolean ok = st.lastOk > 0 && System.currentTimeMillis() - st.lastOk < 20000;
        String s = !st.linked() ? "⏳ شغالة ومستنية الربط: افتح وستروس على الجهاز ده وادخل الكاشير، وهتتربط لوحدها (أو اضغط «ربط الجهاز ده كمحطة» من إعدادات جهاز الكاشير)."
            : ok ? "✅ مربوطة وشغالة. اتطبع من ساعة ما فتحت: " + st.printed : "⚠️ مربوطة بس مش قادرة توصل للسيرفر. اتأكد من النت.";
        status.setText(s);
        StringBuilder b = new StringBuilder();
        synchronized (st) { for (String l : st.logs) b.append(l).append('\n'); }
        log.setText(b.toString());
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        battery.setVisibility(Build.VERSION.SDK_INT >= 23 && !pm.isIgnoringBatteryOptimizations(getPackageName()) ? View.VISIBLE : View.GONE);
        h.postDelayed(this::tick, 2000);
    }

    private void askBattery() {
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            try { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); } catch (Exception ignored) {}
        }
    }

    @Override protected void onDestroy() { h.removeCallbacksAndMessages(null); super.onDestroy(); }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setGravity(Gravity.START);
        return t;
    }

    private Button button(String s) {
        Button x = new Button(this);
        x.setText(s);
        x.setAllCaps(false);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(8);
        x.setLayoutParams(lp);
        return x;
    }

    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density); }
}

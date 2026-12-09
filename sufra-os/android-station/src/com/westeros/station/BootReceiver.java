package com.westeros.station;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts the station when the device turns on (and after an update). */
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        try { StationService.start(c); } catch (Exception ignored) {}
    }
}

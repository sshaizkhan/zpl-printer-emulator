package io.github.sshaizkhan.zplprinter;

import java.util.List;

/** What can go wrong with a printer. All of them hold the labels, except {@link #NO_REPLY}. */
public enum Fault {
    PAUSED("zplPrinterPaused"),
    PAPER_OUT("zplPaperOut", "hqesMediaOut"),
    HEAD_OPEN("zplHeadOpen", "hqesHeadOpen"),
    RIBBON_OUT("zplRibbonOut", "hqesRibbonOut"),
    HEAD_TOO_HOT("zplHeadTooHot", "hqesPrintheadOverTemp"),
    MOTOR_TOO_HOT("zplMotorOverheat", "hqesMotorOverTemp"),
    CUTTER_FAULT("zplCutterFault", "hqesCutterFault"),
    PAPER_JAM("zplPaperJam"),
    REWIND_FAULT("zplRewindFault"),
    /** Prints what arrives over TCP, but never answers. */
    NO_REPLY("tcpNoReply");

    // Some faults are reported by both ~HS and ~HQES
    final List<String> settings;

    Fault(String... settings) {
        this.settings = List.of(settings);
    }
}

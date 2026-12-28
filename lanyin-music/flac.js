/* 澜音云端音源插件：无损音乐（flac.music.hi.cn 聚合站·酷我高品源）
 * 搜索拿 time/sign → getUrl 换 FLAC / 320K / 128K 直链；签名过期时自动按歌名重新搜索补签。
 * 接口为第三方聚合站，若失效只需更新本文件，App 不用发版。
 */
var axios = require('axios');

var BASE = 'https://flac.music.hi.cn/ajax.php?act=';
var HEADERS = {
    'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    'Referer': 'https://flac.music.hi.cn/',
    'Origin': 'https://flac.music.hi.cn',
    'Accept': 'application/json, text/plain, */*'
};

function form(params) {
    var parts = [];
    for (var k in params) {
        if (!Object.prototype.hasOwnProperty.call(params, k)) continue;
        var v = params[k];
        if (v === undefined || v === null) continue;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
    }
    return parts.join('&');
}

async function post(act, params, timeout) {
    var res = await axios.post(BASE + act, form(params), {
        headers: HEADERS,
        timeout: timeout || 12000
    });
    var data = res.data;
    if (typeof data === 'string') {
        var t = data.trim();
        if (t.charAt(0) === '{' || t.charAt(0) === '[') {
            try { data = JSON.parse(t); } catch (e) {}
        }
    }
    if (!data || typeof data !== 'object') throw new Error('接口返回异常');
    return data;
}

function str(v) {
    return v === undefined || v === null ? '' : String(v);
}

function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
}

function itemFrom(x) {
    var id = str(x.id);
    var minfo = Array.isArray(x.minfo) ? x.minfo : [];
    return {
        id: 'flac:' + id,
        title: str(x.name),
        artist: str(x.artist),
        album: str(x.album_name),
        artwork: str(x.pic_url),
        duration: num(x.duration),
        songId: id,
        source: 'kuwo',
        time: x.time,
        sign: str(x.sign),
        minfo: minfo,
        link: str(x.link)
    };
}

async function search(kw, page) {
    kw = str(kw).trim();
    if (!kw) return { data: [] };
    page = Math.max(1, parseInt(page, 10) || 1);
    try {
        var r = await post('search', {
            platform: 'kuwo',
            keyword: kw,
            page: page,
            size: 20
        });
        if (Number(r.code) !== 0 || !r.data) return { data: [] };
        var list = Array.isArray(r.data.list) ? r.data.list : [];
        var out = [];
        for (var i = 0; i < list.length; i++) {
            var it = itemFrom(list[i] || {});
            if (it.songId && it.title) out.push(it);
        }
        return { data: out };
    } catch (e) {
        return { data: [] };
    }
}

function bitrateOf(entry) {
    return num(entry.bitrate);
}

/* 按澜音音质设置排出取链尝试顺序：flac / 320k / 128k，缺档自动降级 */
function orderedEntries(minfo, quality) {
    var list = Array.isArray(minfo) ? minfo.slice() : [];
    if (!list.length) list = [{ format: 'mp3', bitrate: '128', size: '' }];
    var flac = [], mp3 = [];
    for (var i = 0; i < list.length; i++) {
        var e = list[i] || {};
        var fmt = str(e.format).toLowerCase();
        var entry = { format: fmt, bitrate: str(e.bitrate) };
        if (fmt === 'flac') flac.push(entry);
        else if (fmt === 'mp3') mp3.push(entry);
    }
    flac.sort(function (a, b) { return bitrateOf(b) - bitrateOf(a); });
    mp3.sort(function (a, b) { return bitrateOf(b) - bitrateOf(a); });
    var out = [];
    function add(arr) {
        for (var j = 0; j < arr.length; j++) {
            var dup = false;
            for (var k = 0; k < out.length; k++) {
                if (out[k].format === arr[j].format && out[k].bitrate === arr[j].bitrate) dup = true;
            }
            if (!dup) out.push(arr[j]);
        }
    }
    if (quality === 'flac') {
        add(flac); add(mp3);
    } else if (quality === '128k') {
        var low = mp3.filter(function (e) { return bitrateOf(e) <= 128; });
        var high = mp3.filter(function (e) { return bitrateOf(e) > 128; });
        add(low); add(high); add(flac);
    } else {
        var hq = mp3.filter(function (e) { return bitrateOf(e) >= 320; });
        var rest = mp3.filter(function (e) { return bitrateOf(e) < 320; });
        add(hq); add(rest); add(flac);
    }
    if (!out.length) out.push({ format: 'mp3', bitrate: '' });
    return out;
}

function sameSong(a, b) {
    if (!a || !b) return false;
    var aid = str(a.id), bid = str(b.id);
    if (aid && bid && aid === bid) return true;
    return str(a.name).trim() === str(b.name).trim()
        && str(a.artist).trim() === str(b.artist).trim();
}

/* 收藏/历史里的 time/sign 过期时，按歌名重新搜索找回同一首歌的新签名 */
async function refreshItem(item) {
    var title = str(item.title).trim();
    if (!title) return null;
    var kws = [title];
    var clean = title.replace(/[（(【\[].*$/, '').trim();
    if (clean && clean !== title) kws.push(clean);
    for (var i = 0; i < kws.length; i++) {
        try {
            var r = await post('search', {
                platform: 'kuwo',
                keyword: kws[i],
                page: 1,
                size: 20
            });
            if (Number(r.code) !== 0 || !r.data) continue;
            var list = Array.isArray(r.data.list) ? r.data.list : [];
            var target = { id: item.songId, name: item.title, artist: item.artist };
            for (var j = 0; j < list.length; j++) {
                var x = list[j] || {};
                if (!sameSong(x, target)) continue;
                var fresh = itemFrom(x);
                if (fresh.time && fresh.sign) return fresh;
            }
        } catch (e) {}
    }
    return null;
}

async function urlOnce(item, tokens, entry) {
    var r = await post('getUrl', {
        platform: item.source || 'kuwo',
        songid: item.songId,
        format: entry.format,
        bitrate: entry.bitrate,
        time: tokens.time,
        sign: tokens.sign
    }, 15000);
    if (Number(r.code) === 0 && r.data && str(r.data.url)) {
        var u = str(r.data.url);
        if (/^https?:\/\//i.test(u)) return u;
    }
    return '';
}

async function getMediaSource(item, quality) {
    if (!item || !item.songId) return '';
    var entries = orderedEntries(item.minfo, quality);
    var tokens = { time: item.time, sign: str(item.sign) };
    var attempts = [];
    attempts.push(tokens);
    for (var pass = 0; pass < 2; pass++) {
        if (pass === 1) {
            var fresh = await refreshItem(item);
            if (!fresh || !fresh.time || !fresh.sign) break;
            if (fresh.minfo && fresh.minfo.length) entries = orderedEntries(fresh.minfo, quality);
            tokens = { time: fresh.time, sign: str(fresh.sign) };
            /* 新旧签名相同就不必再试一遍 */
            if (str(tokens.sign) === str(item.sign) && String(tokens.time) === String(item.time)) break;
        }
        for (var i = 0; i < entries.length; i++) {
            try {
                var u = await urlOnce(item, tokens, entries[i]);
                if (u) return u;
            } catch (e) {}
        }
    }
    return '';
}

async function lyricOnce(item, tokens) {
    try {
        var r = await post('getLyric', {
            platform: item.source || 'kuwo',
            songid: item.songId,
            time: tokens.time,
            sign: tokens.sign
        }, 12000);
        if (Number(r.code) === 0 && typeof r.data === 'string' && r.data.trim()) return r.data;
    } catch (e) {}
    return '';
}

async function getLyric(item) {
    if (!item || !item.songId) return { rawLrc: '' };
    var tokens = { time: item.time, sign: str(item.sign) };
    var lrc = await lyricOnce(item, tokens);
    if (!lrc) {
        var fresh = await refreshItem(item);
        if (fresh && fresh.time && fresh.sign) {
            lrc = await lyricOnce(item, { time: fresh.time, sign: str(fresh.sign) });
        }
    }
    return { rawLrc: lrc || '' };
}

module.exports = {
    platform: '无损音乐',
    version: '1.0.0',
    search: search,
    getMediaSource: getMediaSource,
    getLyric: getLyric
};
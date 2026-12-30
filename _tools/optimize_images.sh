#!/bin/sh
# Generate display copies with ImageMagick 7 and FFmpeg with WebP support. Keep the originals at their stable URLs.
set -eu
cd "$(dirname "$0")/.."
mkdir -p img/web

encode() {
    magick "img/$1" -auto-orient -resize "${3}x>" -strip -quality "$4" \
        -define webp:method=6 "img/web/$2.webp"
}

# Keep the watch page and home posters in sync with the same original still.
ffmpeg -hide_banner -nostdin -loglevel error -y -i img/web/engineering-overview.webp \
    -map_metadata -1 -an -vf scale=960:540:flags=lanczos -frames:v 1 -c:v libwebp \
    -compression_level 6 -quality 82 -pix_fmt yuv420p img/web/engineering-overview-960.webp
encode web/engineering-overview.webp engineering-overview-640 640 88

# Photos are shown at up to 260 and 370 CSS pixels, respectively.
encode headshot.jpg headshot-320 320 88
encode headshot.jpg headshot-552 552 89
# Preserve the hockey photographer's copyright field.
for width in 420 840; do
    magick img/HockeyPic.jpg -auto-orient -resize "${width}x>" +profile '!exif' -quality 86 \
        -define webp:method=6 "img/web/hockey-$width.webp"
done

# Marks retain alpha and are supplied at up to 3x their display resolution.
for name in ghlogo lilogo; do encode "$name.png" "$name" 72 100; done
for name in LM2 Verse hackculogo carmel sec+ nasa-logo MSL sugar; do
    encode "$name.png" "$name" 192 93
done
encode loneStar.png loneStar 192 85
encode culogo.png culogo 336 96

# Keep small labels legible when the project notes are expanded.
encode mancala.png mancala 1200 94
encode newplot.png newplot 680 100
encode MHP.png MHP 1200 94
encode site.png site 1200 90
for name in Dungeon1 Dungeon2; do encode "$name.png" "$name" 800 94; done
for name in card-game-preview ufo-preview; do encode "$name.jpg" "$name" 800 86; done

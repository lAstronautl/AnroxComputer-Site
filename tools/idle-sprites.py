"""Вырезает спрайты для «АнКо Idle» из спрайтов фракции АнКо в StarHorizon (SS14) и пишет авторство.

Запуск из корня сайта:  python3 tools/idle-sprites.py /путь/к/StarHorizon
Берётся первый кадр нужного состояния RSI (32×32). Результат — assets/img/idle/<id>.png
и assets/img/idle/CREDITS.md (лицензии и авторы из meta.json каждого RSI).
"""
import json
import os
import sys

from PIL import Image

# id картинки → (RSI относительно папки фракции АнКо, состояние); всё — из _Horizon/_Fractions/AnCo
ANCO = os.path.join('_Horizon', '_Fractions', 'AnCo')
SPRITES = {
    # шахта
    'rock': ('Structures/Decoration/rock.rsi', 'AnCoRock'),
    'kazmie_ore': ('Objects/Materials/material.rsi', 'kazmieore'),
    'ardon_ore': ('Objects/Materials/material.rsi', 'ardonore'),
    'ardon_crystal': ('Structures/Specific/crystallardon.rsi', 'crystall'),
    'efs_crystal': ('Structures/Decoration/crystall.rsi', 'EFS'),
    'anomaly': ('Objects/Specific/Anomaly/anomaly.rsi', 'anom'),
    # плавильня
    'kazmie': ('Objects/Materials/material.rsi', 'kazmie'),
    'ardon': ('Objects/Materials/material.rsi', 'ardon'),
    'kazmie_plate': ('Objects/Materials/material.rsi', 'kazmie_3'),
    'ardon_plate': ('Objects/Materials/material.rsi', 'ardon_2'),
    'ardon_block': ('Objects/Materials/material.rsi', 'ardon_3'),
    # оранжерея
    'grass': ('Structures/flora.rsi', 'grass'),
    'mushroom': ('Structures/flora.rsi', 'mushroom'),
    'ballflower': ('Structures/flora.rsi', 'ball'),
    'vine': ('Structures/flora.rsi', 'sliced'),
    'bigmushroom': ('Structures/flora.rsi', 'big-mushroom'),
    'mimic': ('Structures/flora.rsi', 'mimic'),
    # пищеблок
    'ardonwater': ('Objects/Food/ardonwater.rsi', 'icon'),
    'snacks': ('Objects/Food/snacks.rsi', 'icon'),
    'drink': ('Objects/Food/drink.rsi', 'icon'),
    'ration': ('Objects/Misc/ration.rsi', 'icon'),
    'ardonwine': ('Objects/Food/ardonwine.rsi', 'icon'),
    'ardonvodka': ('Objects/Food/ardonvodka.rsi', 'icon'),
    # фабрикатор
    'board_other': ('Objects/Misc/ciruitboard.rsi', 'boardother'),
    'board_console': ('Objects/Misc/ciruitboard.rsi', 'boardconsole'),
    'board_drill': ('Objects/Misc/ciruitboard.rsi', 'boarddrill'),
    'board_crypto': ('Objects/Misc/ciruitboard.rsi', 'boardcrypto'),
    'board_engine': ('Objects/Misc/ciruitboard.rsi', 'boardengine'),
    'core': ('Objects/Power/core.rsi', 'core'),
    'board_proto': ('Objects/Misc/ciruitboard.rsi', 'boardproto'),
    # майнинг ЕндКоина
    'endcoin': ('Objects/Misc/coin.rsi', 'ancocoin'),
    'cryptodisk': ('Objects/Misc/disk.rsi', 'disk'),
    'cryptokey': ('Objects/Devices/encryptionkeys.rsi', 'crypto-base'),
    'bankcard': ('Objects/Misc/bureaucracy.rsi', 'anrox_card'),
    # отделы и разделы
    'logo': ('Structures/Wallmounts/posters.rsi', 'ancologo'),
    'skill-mining': ('Structures/Machines/drill.rsi', 'icon'),
    'skill-smelting': ('Structures/Machines/onefabtic.rsi', 'icon'),
    'skill-hydro': ('Structures/flora.rsi', 'seed'),
    'skill-kitchen': ('Structures/Machines/onefabticitem.rsi', 'icon'),
    'skill-science': ('Structures/Machines/protoplat.rsi', 'icon'),
    'skill-crypto': ('Structures/Machines/endimachine.rsi', 'icon'),
    'skill-store': ('Structures/Storage/Closets/crate.rsi', 'ancocrate'),
    'skill-shop': ('Structures/Wallmounts/posters.rsi', 'money'),
    'skill-help': ('Structures/Wallmounts/posters.rsi', 'anco'),
    # снабжение
    'up-shovel': ('Objects/Weapons/Melee/shovel.rsi', 'icon'),
    'up-omegatool': ('Objects/Tools/omegatool.rsi', 'icon'),
    'up-minebot': ('Mobs/bot.rsi', 'mine-icon'),
    'up-molot': ('Objects/Weapons/Melee/molot.rsi', 'icon'),
    'up-fabother': ('Structures/Machines/fabricatorother.rsi', 'icon'),
    'up-crabbot': ('Mobs/bot.rsi', 'crab-icon'),
    'up-axe': ('Objects/Weapons/Melee/axe.rsi', 'icon'),
    'up-container': ('Objects/Specific/Chemistry/container.rsi', 'container'),
    'up-mushbot': ('Mobs/bot.rsi', 'mush-icon'),
    'up-flippo': ('Objects/Tools/Lighters/flippo.rsi', 'icon'),
    'up-boxline': ('Objects/Storage/box.rsi', 'ancoboxlong'),
    'up-flatpack': ('Objects/Misc/flatpack.rsi', 'flatpack'),
    'up-modstation': ('Objects/Misc/modstation.rsi', 'base'),
    'up-fabweapon': ('Structures/Machines/fabricatorweapon.rsi', 'icon'),
    'up-fabsuit': ('Structures/Machines/fabricatorsuit.rsi', 'icon'),
    'up-server': ('Structures/Machines/server.rsi', 'icon'),
    'up-miner': ('Structures/Machines/miner.rsi', 'icon'),
    'up-uplink': ('Structures/Machines/uplink.rsi', 'ancoUplink'),
    'up-generator': ('Structures/Machines/generator.rsi', 'icon'),
    'up-titan': ('Mobs/bot.rsi', 'titan-icon'),
}

# спрайты фракции — под CLA StarHorizon: публиковать можно только с разрешения руководства сервера
ALLOWED = ('CLA with hosting restrictions', 'CC-BY-SA-3.0', 'CC-BY-NC-SA-3.0', 'CC-BY-SA-4.0', 'CC-BY-3.0', 'CC0-1.0', 'MIT')


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    textures = os.path.join(sys.argv[1], 'Resources', 'Textures', ANCO)
    out = os.path.join('assets', 'img', 'idle')
    os.makedirs(out, exist_ok=True)
    for old in os.listdir(out):  # прошлый набор целиком заменяется
        if old.endswith('.png'):
            os.remove(os.path.join(out, old))
    credits = {}
    for sprite, (rsi, state) in SPRITES.items():
        folder = os.path.join(textures, rsi)
        with open(os.path.join(folder, 'meta.json'), encoding='utf-8-sig') as fh:
            meta = json.load(fh)
        license_ = meta.get('license', '')
        if license_ not in ALLOWED:
            sys.exit(f'{rsi}: лицензия {license_!r} не подходит')
        names = [s['name'] for s in meta['states']]
        if state not in names:
            sys.exit(f'{rsi}: нет состояния {state!r}')
        w, h = meta['size']['x'], meta['size']['y']
        image = Image.open(os.path.join(folder, f'{state}.png')).convert('RGBA')
        frame = image.crop((0, 0, w, h))
        frame.save(os.path.join(out, f'{sprite}.png'), optimize=True)
        credits.setdefault((rsi, license_, meta.get('copyright', '').strip()), []).append(sprite)

    lines = [
        '# Спрайты «АнКо Idle»',
        '',
        'Взяты из репозитория сервера StarHorizon (Space Station 14): `Resources/Textures/_Horizon/_Fractions/AnCo` —',
        'спрайты фракции AnroxComputers. Лицензия — CLA StarHorizon с ограничением на хостинг',
        '(https://github.com/StarHorizon14/StarHorizon/blob/master/LICENSE-CLA.txt): размещены на сайте фракции',
        'с разрешения руководства StarHorizon. Копировать и использовать их в других местах нельзя.',
        'Каждая картинка — первый кадр состояния RSI. Лицензии и авторы — из `meta.json` исходного RSI.',
        'Изменения: вырезан один кадр 32×32. Собрано скриптом `tools/idle-sprites.py`.',
        '',
    ]
    for (rsi, license_, copyright_), sprites in sorted(credits.items()):
        lines.append(f'- `_Horizon/_Fractions/AnCo/{rsi}` — {license_}. {copyright_} → {", ".join(sorted(sprites))}')
    lines.append('')
    with open(os.path.join(out, 'CREDITS.md'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines))
    print(f'{len(SPRITES)} спрайтов → {out}')


if __name__ == '__main__':
    main()

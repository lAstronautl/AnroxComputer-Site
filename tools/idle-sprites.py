"""Вырезает спрайты для «АнКо Idle» из текстур StarHorizon (SS14) и пишет авторство.

Запуск из корня сайта:  python3 tools/idle-sprites.py /путь/к/StarHorizon
Берётся первый кадр нужного состояния RSI (32×32). Результат — assets/img/idle/<id>.png
и assets/img/idle/CREDITS.md (лицензии и авторы из meta.json каждого RSI).
"""
import json
import os
import sys

from PIL import Image

# id картинки → (RSI относительно Resources/Textures, состояние)
SPRITES = {
    # руда
    'coal': ('Objects/Materials/ore.rsi', 'coal'),
    'iron': ('Objects/Materials/ore.rsi', 'iron'),
    'quartz': ('Objects/Materials/ore.rsi', 'spacequartz'),
    'silver': ('Objects/Materials/ore.rsi', 'silver'),
    'gold': ('Objects/Materials/ore.rsi', 'gold'),
    'plasma': ('Objects/Materials/ore.rsi', 'plasma'),
    'uranium': ('Objects/Materials/ore.rsi', 'uranium'),
    'diamond': ('Objects/Materials/ore.rsi', 'diamond'),
    'bananium': ('Objects/Materials/ore.rsi', 'bananium'),
    # материалы
    'steel': ('Objects/Materials/Sheets/metal.rsi', 'steel'),
    'glass': ('Objects/Materials/Sheets/glass.rsi', 'glass'),
    'silver_ingot': ('Objects/Materials/ingots.rsi', 'silver'),
    'gold_ingot': ('Objects/Materials/ingots.rsi', 'gold'),
    'plasteel': ('Objects/Materials/Sheets/metal.rsi', 'plasteel'),
    'uglass': ('Objects/Materials/Sheets/glass.rsi', 'uglass'),
    'diamond_gem': ('Objects/Materials/materials.rsi', 'diamond'),
    'bananium_sheet': ('Objects/Materials/materials.rsi', 'bananium'),
    # гидропоника
    'wheat': ('Objects/Specific/Hydroponics/wheat.rsi', 'produce'),
    'potato': ('Objects/Specific/Hydroponics/potato.rsi', 'produce'),
    'tomato': ('Objects/Specific/Hydroponics/tomato.rsi', 'produce'),
    'carrot': ('Objects/Specific/Hydroponics/carrot.rsi', 'produce'),
    'corn': ('Objects/Specific/Hydroponics/corn.rsi', 'produce'),
    'apple': ('Objects/Specific/Hydroponics/apple.rsi', 'produce'),
    'watermelon': ('Objects/Specific/Hydroponics/watermelon.rsi', 'produce'),
    'golden_apple': ('Objects/Specific/Hydroponics/golden_apple.rsi', 'produce'),
    # кухня
    'bread': ('Objects/Consumable/Food/Baked/bread.rsi', 'plain'),
    'fries': ('Objects/Consumable/Food/meals.rsi', 'fries'),
    'pizza': ('Objects/Consumable/Food/Baked/pizza.rsi', 'margherita'),
    'carrot_cake': ('Objects/Consumable/Food/Baked/cake.rsi', 'carrot'),
    'cornbread': ('Objects/Consumable/Food/Baked/bread.rsi', 'cornbread'),
    'apple_pie': ('Objects/Consumable/Food/Baked/pie.rsi', 'apple'),
    'fruit_bowl': ('Objects/Consumable/Food/meals.rsi', 'melonfruitbowl'),
    'golden_pie': ('Objects/Consumable/Food/Baked/pie.rsi', 'gapple'),
    # НИО
    'matter_bin': ('Objects/Misc/stock_parts.rsi', 'matter_bin'),
    'capacitor': ('Objects/Misc/stock_parts.rsi', 'capacitor'),
    'micro_laser': ('Objects/Misc/stock_parts.rsi', 'micro_laser'),
    'scan_module': ('Objects/Misc/stock_parts.rsi', 'scan_module'),
    'cpuboard': ('Objects/Misc/module.rsi', 'cpuboard'),
    'super_capacitor': ('Objects/Misc/stock_parts.rsi', 'super_capacitor'),
    'bluespace_bin': ('Objects/Misc/stock_parts.rsi', 'bluespace_matter_bin'),
    # майнинг ЕндКоина
    'endshard': ('Objects/Misc/coins.rsi', 'coin_iron'),
    'endcoin': ('Objects/Misc/coins.rsi', 'coin_silver'),
    'cryptodisk': ('Objects/Misc/module.rsi', 'datadisk_encrypted'),
    'endcoin_gold': ('Objects/Misc/coins.rsi', 'coin_gold'),
    'cryptokey': ('Objects/Misc/stock_parts.rsi', 'ansible_crystal'),
    # отделы
    'skill-mining': ('Objects/Weapons/Melee/pickaxe.rsi', 'pickaxe'),
    'skill-smelting': ('Structures/Machines/ore_processor.rsi', 'icon'),
    'skill-hydro': ('Objects/Specific/Hydroponics/seeds.rsi', 'seed'),
    'skill-kitchen': ('Structures/Machines/microwave.rsi', 'mw'),
    'skill-science': ('Structures/Machines/protolathe.rsi', 'icon'),
    'skill-crypto': ('Structures/Machines/server.rsi', 'server-on'),
    'skill-store': ('Objects/Specific/Mining/ore_bag.rsi', 'icon'),
    'skill-shop': ('Objects/Economy/cash.rsi', 'cash_100'),
    # снабжение
    'up-handdrill': ('Objects/Tools/handdrill.rsi', 'handdrill'),
    'up-orebag': ('Objects/Specific/Mining/ore_bag.rsi', 'icon'),
    'up-diamonddrill': ('Objects/Tools/handdrilldiamond.rsi', 'handdrill'),
    'up-welder': ('Objects/Tools/welder.rsi', 'icon'),
    'up-welder2': ('Objects/Tools/welder_industrial.rsi', 'icon'),
    'up-welder3': ('Objects/Tools/welder_experimental.rsi', 'icon'),
    'up-shovel': ('Objects/Tools/shovel.rsi', 'icon'),
    'up-seedext': ('Structures/Machines/seed_extractor.rsi', 'seedextractor'),
    'up-hydrodisk': ('Objects/Misc/module.rsi', 'datadisk_hydro'),
    'up-rollingpin': ('Objects/Tools/rolling_pin.rsi', 'icon'),
    'up-microwave': ('Structures/Machines/microwave.rsi', 'mw'),
    'up-grill': ('Structures/Machines/electric_grill.rsi', 'high'),
    'up-rped': ('Objects/Specific/Research/rped.rsi', 'icon'),
    'up-protolathe': ('Structures/Machines/protolathe.rsi', 'icon'),
    'up-imprinter': ('Structures/Machines/circuit_imprinter.rsi', 'icon'),
    'up-hdd': ('Objects/Misc/stock_parts.rsi', 'hdd2'),
    'up-server': ('Structures/Machines/server.rsi', 'server'),
    'up-telecomms': ('Structures/Machines/telecomms.rsi', 'telecom-on'),
    'up-cell': ('Objects/Power/power_cells.rsi', 'high'),
    'up-cell2': ('Objects/Power/power_cells.rsi', 'microreactor'),
}

ALLOWED = ('CC-BY-SA-3.0', 'CC-BY-NC-SA-3.0', 'CC-BY-SA-4.0', 'CC-BY-3.0', 'CC0-1.0', 'MIT')


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    textures = os.path.join(sys.argv[1], 'Resources', 'Textures')
    out = os.path.join('assets', 'img', 'idle')
    os.makedirs(out, exist_ok=True)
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
        'Взяты из репозитория сервера StarHorizon (Space Station 14): `Resources/Textures`.',
        'Каждая картинка — первый кадр состояния RSI. Лицензии и авторы — из `meta.json` исходного RSI.',
        'Изменения: вырезан один кадр 32×32. Собрано скриптом `tools/idle-sprites.py`.',
        '',
    ]
    for (rsi, license_, copyright_), sprites in sorted(credits.items()):
        lines.append(f'- `{rsi}` — {license_}. {copyright_} → {", ".join(sorted(sprites))}')
    lines.append('')
    with open(os.path.join(out, 'CREDITS.md'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines))
    print(f'{len(SPRITES)} спрайтов → {out}')


if __name__ == '__main__':
    main()

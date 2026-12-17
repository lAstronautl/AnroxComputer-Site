"""Вырезает спрайты для «АнКо Idle» из спрайтов фракции АнКо в StarHorizon (SS14) и пишет авторство.

Запуск из корня сайта:  python3 tools/idle-sprites.py /путь/к/StarHorizon
Берётся первый кадр нужного состояния RSI (32×32, у крупных мобов и машин — весь кадр). Результат — assets/img/idle/<id>.png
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
    # оружейная: оружие
    'knife': ('Objects/Weapons/Melee/knife.rsi', 'icon'),
    'stunbaton': ('Objects/Weapons/Melee/stunbaton.rsi', 'stunbaton_off'),
    'sabre': ('Objects/Weapons/Melee/sabre.rsi', 'icon'),
    'spire': ('Objects/Weapons/Melee/spire.rsi', 'icon'),
    'sword': ('Objects/Weapons/Melee/sword.rsi', 'icon'),
    'line': ('Objects/Weapons/Melee/line.rsi', 'icon'),
    'pistol': ('Objects/Weapons/Guns/Ballistic/semiauto-pistol.rsi', 'icon'),
    'vector': ('Objects/Weapons/Guns/Ballistic/vector.rsi', 'icon'),
    'shotgun': ('Objects/Weapons/Guns/Ballistic/shotgun.rsi', 'icon'),
    'rifle': ('Objects/Weapons/Guns/Ballistic/semiauto-rifle.rsi', 'icon'),
    'autorifle': ('Objects/Weapons/Guns/Ballistic/fullauto-rifle.rsi', 'icon'),
    'heatgun': ('Objects/Weapons/Guns/Battery/heatgun.rsi', 'icon'),
    'ammo_pistol': ('Objects/Weapons/Ammo/Magazine/35_pistol_mag.rsi', 'icon'),
    'ammo_shotgun': ('Objects/Weapons/Ammo/Magazine/50_shotgun_mag.rsi', 'icon'),
    'ammo_rifle': ('Objects/Weapons/Ammo/Magazine/30_rifle_mag.rsi', 'icon'),
    # оружейная: броня и прочее
    'helmet': ('Clothing/Head/Helmets/helmet.rsi', 'icon'),
    'helmet_armor': ('Clothing/Head/Helmets/helmet_armor.rsi', 'icon'),
    'dusk_helm': ('Clothing/Head/Hardsuits/dusk.rsi', 'icon'),
    'titan_helm': ('Clothing/Head/Hardsuits/titanh.rsi', 'icon'),
    'vest': ('Clothing/OuterClothing/Vests/vest.rsi', 'icon'),
    'granite': ('Clothing/OuterClothing/Hardsuits/granite.rsi', 'icon'),
    'knight': ('Clothing/OuterClothing/Hardsuits/knight.rsi', 'icon'),
    'titan_suit': ('Clothing/OuterClothing/Hardsuits/titan.rsi', 'icon'),
    'gloves': ('Clothing/Hands/Gloves/gloves.rsi', 'icon'),
    'kazmie_gloves': ('Clothing/Hands/Gloves/kazmie-gloves.rsi', 'icon'),
    'titan_gloves': ('Clothing/Hands/Gloves/titan-gloves.rsi', 'icon'),
    'boots': ('Clothing/Shoes/Boots/boot.rsi', 'icon'),
    'heavy_boots': ('Clothing/Shoes/Boots/heavy-boot.rsi', 'icon'),
    'magboots': ('Clothing/Shoes/Boots/magboots.rsi', 'icon'),
    'glasses': ('Clothing/Eyes/glasses.rsi', 'icon'),
    'glasseshud': ('Clothing/Eyes/glasseshud.rsi', 'icon'),
    'glassesnight': ('Clothing/Eyes/glassesnight.rsi', 'icon'),
    'medkit': ('Objects/Specific/Medical/firstaidkits.rsi', 'kit'),
    'medipen': ('Objects/Specific/Medical/medipen.rsi', 'omega'),
    'keycard': ('Objects/Misc/idcard.rsi', 'default'),
    'medal': ('Clothing/Neck/Medals/medal.rsi', 'icon'),
    'cloak': ('Clothing/Neck/Cloaks/cloak.rsi', 'icon'),
    # компаньоны
    'pet_ripsi': ('Objects/Fun/plushene.rsi', 'ripsi'),
    'pet_engineer': ('Objects/Fun/plushene.rsi', 'engineer'),
    'pet_uma': ('Mobs/Cat/uma.rsi', 'uma'),
    'pet_catsoid': ('Mobs/Cat/catsoid.rsi', 'catsoid'),
    'pet_cyclop': ('Objects/Fun/plushene.rsi', 'cyclop'),
    'pet_crab': ('Mobs/bot.rsi', 'crab-icon'),
    'pet_luma': ('Objects/Fun/plushene.rsi', 'Luma'),
    'pet_titan': ('Objects/Fun/plushene.rsi', 'titan'),
    'pet_knight': ('Objects/Fun/plushene.rsi', 'knight'),
    # враги
    'mob-mouse': ('Mobs/fauna.rsi', 'mouse'),
    'mob-pica': ('Mobs/fauna.rsi', 'pica'),
    'mob-slice': ('Mobs/fauna.rsi', 'slice'),
    'mob-spider': ('Mobs/fauna.rsi', 'spider'),
    'mob-tonk': ('Mobs/fauna.rsi', 'tonk'),
    'mob-flyer': ('Mobs/fauna.rsi', 'flyer'),
    'mob-minebot': ('Mobs/bot.rsi', 'mine-bot'),
    'mob-crab': ('Mobs/bot.rsi', 'crab-bot'),
    'mob-scout': ('Mobs/flybot.rsi', 'flysmall'),
    'mob-combatbot': ('Mobs/bot.rsi', 'combat-bot'),
    'mob-mushbot': ('Mobs/bot.rsi', 'mush-bot'),
    'mob-assault': ('Mobs/flybot.rsi', 'flymedium'),
    'mob-cyclop': ('Mobs/bot.rsi', 'cyclop-bot'),
    'mob-predator': ('Mobs/bot.rsi', 'predator-bot'),
    'mob-titanbot': ('Mobs/bot.rsi', 'titan-bot'),
    'mob-heavy': ('Mobs/flybot.rsi', 'flyhuge'),
    'mob-goliath': ('Mobs/goliath.rsi', 'goliath'),
    'mob-begemoth': ('Mobs/bot.rsi', 'begemoth-bot'),
    'mob-larry': ('Mobs/bot.rsi', 'evil-larry'),
    'player': ('Mobs/Species/Ripsoid/parts.rsi', 'full'),
    # отделы и разделы
    'logo': ('Structures/Wallmounts/posters.rsi', 'ancologo'),
    'skill-mining': ('Structures/Machines/drill.rsi', 'icon'),
    'skill-smelting': ('Structures/Machines/onefabtic.rsi', 'icon'),
    'skill-hydro': ('Structures/flora.rsi', 'seed'),
    'skill-kitchen': ('Structures/Machines/onefabticitem.rsi', 'icon'),
    'skill-science': ('Structures/Machines/protoplat.rsi', 'icon'),
    'skill-crypto': ('Structures/Machines/endimachine.rsi', 'icon'),
    'skill-armory': ('Structures/Machines/fabricatorweapon.rsi', 'icon'),
    'skill-combat': ('Structures/Wallmounts/posters.rsi', 'citadel'),
    'skill-gear': ('Objects/Storage/Cases/guncaseshort.rsi', 'icon'),
    'skill-accuracy': ('Clothing/Eyes/glasseshud.rsi', 'icon'),
    'skill-power': ('Clothing/Hands/Gloves/titan-gloves.rsi', 'icon'),
    'skill-ranged': ('Objects/Weapons/Guns/Ballistic/order-pistol.rsi', 'icon'),
    'skill-evasion': ('Objects/Weapons/Melee/shields.rsi', 'bullet-icon'),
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
    'up-fabsuit': ('Structures/Machines/fabricatorsuit.rsi', 'icon'),
    'up-telepad': ('Structures/Machines/telepad.rsi', 'offline'),
    'up-weaponvend': ('Structures/Machines/VendingMachines/weapon.rsi', 'off'),
    'up-fabweapon': ('Objects/Storage/Cases/guncaselong.rsi', 'icon'),
    'up-protopod': ('Structures/Machines/cloning.rsi', 'pod_0'),
    'up-server': ('Structures/Machines/server.rsi', 'icon'),
    'up-miner': ('Structures/Machines/miner.rsi', 'icon'),
    'up-uplink': ('Structures/Machines/uplink.rsi', 'ancoUplink'),
    'up-generator': ('Structures/Machines/generator.rsi', 'icon'),
    'up-titan': ('Mobs/bot.rsi', 'titan-icon'),
    'up-closet': ('Structures/Storage/Closets/closet.rsi', 'ancocloset'),
    'up-closetwall': ('Structures/Storage/Closets/closetwall.rsi', 'ancocloset'),
    'up-cratebig': ('Objects/Storage/Cases/miligalax-case-long.rsi', 'icon'),
    'up-autoeat': ('Objects/Specific/Medical/hypospray.rsi', 'hypo'),
    'up-foodsave': ('Objects/Specific/Medical/capsulemedipen.rsi', 'hypo'),
    'up-satchel': ('Clothing/Back/Satchels/satchel.rsi', 'icon'),
    'up-bigsatchel': ('Clothing/Back/Satchels/big.rsi', 'icon'),
    'up-trainer': ('Structures/Decoration/ripsoidstatue.rsi', 'ripsi'),
    # «давай всё»: стимуляторы, инструменты, скрытые отделы, НИО, СБ, хроно, реестр
    'stim_mining': ('Objects/Specific/Medical/capsulemedipen.rsi', 'cartridge'),
    'stim_smelting': ('Objects/Tanks/tanks.rsi', 'icon'),
    'stim_hydro': ('Objects/Specific/Chemistry/container.rsi', 'container'),
    'stim_kitchen': ('Objects/Specific/Medical/implanter.rsi', 'implanter1'),
    'stim_science': ('Objects/Specific/Medical/medtool.rsi/mender-pirs.rsi', 'icon'),
    'stim_armory': ('Objects/Specific/Medical/medtool.rsi/mender-brute.rsi', 'icon'),
    'stim_crypto': ('Objects/Tanks/Jetpacks/jet.rsi', 'icon'),
    'stim_contraband': ('Objects/Specific/Medical/medipen.rsi', 'omega_defib'),
    'stim_blackmarket': ('Objects/Misc/stamps.rsi', 'stamp'),
    'tool_mining': ('Clothing/Belt/belt_webbing.rsi', 'icon'),
    'tool_smelting': ('Clothing/Mask/combatmask.rsi', 'icon'),
    'tool_hydro': ('Clothing/Belt/belt.rsi', 'icon'),
    'tool_kitchen': ('Clothing/Headset/ears.rsi', 'icon'),
    'tool_science': ('Objects/Devices/configuration.rsi', 'icon'),
    'tool_armory': ('Clothing/Belt/sheath.rsi', 'icon'),
    'tool_crypto': ('Structures/Storage/Closets/boximplant.rsi', 'icon'),
    'tool_contraband': ('Clothing/Mask/biomask.rsi', 'icon'),
    'tool_blackmarket': ('Objects/Storage/Cases/guncaseheavy.rsi', 'icon'),
    'grenade': ('Objects/Weapons/Grenades/grenade.rsi', 'icon'),
    'handcuffs': ('Objects/Misc/handcuffs.rsi', 'handcuff'),
    'botgrenade': ('Objects/Weapons/Grenades/bot-grenade.rsi', 'icon'),
    'c4': ('Objects/Weapons/Grenades/c4.rsi', 'icon'),
    'clustergrenade': ('Objects/Weapons/Grenades/cluster-grenade.rsi', 'icon'),
    'explocase': ('Objects/Storage/Cases/explosivescaseshort.rsi', 'icon'),
    'flashpen': ('Objects/Misc/pen.rsi', 'anco-pen'),
    'wallet': ('Clothing/Wallet/leather.rsi', 'closed-cash'),
    'greypda': ('Objects/Devices/pda.rsi', 'pda'),
    'mgcase': ('Objects/Storage/Cases/miligalax-case-long.rsi', 'icon'),
    'blackcard': ('Objects/Misc/idcard.rsi', 'counselor'),
    'pet_catsoid2': ('Mobs/Cat/catsoid.rsi', 'catsoid'),
    'pet_uma2': ('Mobs/Cat/uma.rsi', 'uma'),
    'up-tray1': ('Structures/Decoration/plant.rsi', 'grass'),
    'up-tray2': ('Structures/Decoration/plant.rsi', 'big-mushroom'),
    'up-oven1': ('Structures/Machines/gyroscope.rsi', 'base'),
    'up-oven2': ('Structures/Machines/thruster.rsi', 'base'),
    'up-oven3': ('Structures/Machines/Computers/computer.rsi', 'base'),
    'up-streak1': ('Structures/Decoration/banner.rsi', 'banner_AnCo'),
    'up-streak2': ('Structures/Decoration/kazmie-table.rsi', 'full'),
    'up-rdserver1': ('Structures/Machines/fax_machine.rsi', 'icon'),
    'up-rdserver2': ('Structures/Machines/gateway.rsi', 'frame'),
    'up-chrono1': ('Structures/Wallmounts/posters.rsi', 'reactor'),
    'up-chrono2': ('Structures/Wallmounts/posters.rsi', 'core'),
    'up-speed75': ('Structures/Wallmounts/posters.rsi', 'power'),
    'up-speed10': ('Structures/Wallmounts/posters.rsi', 'ships'),
    'up-huntradio': ('Structures/Wallmounts/posters.rsi', 'join'),
    'up-unlock-contraband': ('Structures/Machines/bombs.rsi', 'anco-bomb'),
    'up-unlock-blackmarket': ('Clothing/Wallet/leather.rsi', 'open-cash'),
    'skill-contraband': ('Objects/Storage/Cases/explosivescaseshort.rsi', 'icon'),
    'skill-blackmarket': ('Structures/Wallmounts/posters.rsi', 'miligalax'),
    'skill-research': ('Structures/Machines/fax_machine.rsi', 'icon'),
    'skill-hunting': ('Structures/Wallmounts/posters.rsi', 'ripsoid'),
    'skill-chrono': ('Structures/Wallmounts/posters.rsi', 'temperature'),
    'skill-registry': ('Structures/Decoration/banner.rsi', 'banner_AnCo'),
}

# одетый боец: id вещи → (RSI, состояние «надето» или «в руке»); берётся кадр «лицом к нам»
WORN = {
    'base': ('Mobs/Species/Ripsoid/parts.rsi', 'full'),
    'uniform': ('Clothing/Uniforms/uniform.rsi', 'equipped-INNERCLOTHING'),
    'knife': ('Objects/Weapons/Melee/knife.rsi', 'inhand-right'),
    'stunbaton': ('Objects/Weapons/Melee/stunbaton.rsi', 'off-inhand-right'),
    'sabre': ('Objects/Weapons/Melee/sabre.rsi', 'inhand-right'),
    'spire': ('Objects/Weapons/Melee/spire.rsi', 'inhand-right'),
    'sword': ('Objects/Weapons/Melee/sword.rsi', 'inhand-right'),
    'line': ('Objects/Weapons/Melee/line.rsi', 'inhand-right'),
    'pistol': ('Objects/Weapons/Guns/Ballistic/semiauto-pistol.rsi', 'inhand-right'),
    'vector': ('Objects/Weapons/Guns/Ballistic/vector.rsi', 'inhand-right'),
    'shotgun': ('Objects/Weapons/Guns/Ballistic/shotgun.rsi', 'inhand-right'),
    'rifle': ('Objects/Weapons/Guns/Ballistic/semiauto-rifle.rsi', 'inhand-right'),
    'autorifle': ('Objects/Weapons/Guns/Ballistic/fullauto-rifle.rsi', 'inhand-right'),
    'heatgun': ('Objects/Weapons/Guns/Battery/heatgun.rsi', 'inhand-right'),
    'helmet': ('Clothing/Head/Helmets/helmet.rsi', 'equipped-HELMET'),
    'helmet_armor': ('Clothing/Head/Helmets/helmet_armor.rsi', 'equipped-HELMET'),
    'dusk_helm': ('Clothing/Head/Hardsuits/dusk.rsi', 'equipped-HELMET'),
    'titan_helm': ('Clothing/Head/Hardsuits/titanh.rsi', 'off-equipped-HELMET'),
    'vest': ('Clothing/OuterClothing/Vests/vest.rsi', 'equipped-OUTERCLOTHING'),
    'granite': ('Clothing/OuterClothing/Hardsuits/granite.rsi', 'equipped-OUTERCLOTHING'),
    'knight': ('Clothing/OuterClothing/Hardsuits/knight.rsi', 'equipped-OUTERCLOTHING'),
    'titan_suit': ('Clothing/OuterClothing/Hardsuits/titan.rsi', 'equipped-OUTERCLOTHING'),
    'gloves': ('Clothing/Hands/Gloves/gloves.rsi', 'equipped-HAND'),
    'kazmie_gloves': ('Clothing/Hands/Gloves/kazmie-gloves.rsi', 'equipped-HAND'),
    'titan_gloves': ('Clothing/Hands/Gloves/titan-gloves.rsi', 'equipped-HAND'),
    'boots': ('Clothing/Shoes/Boots/boot.rsi', 'equipped-FEET'),
    'heavy_boots': ('Clothing/Shoes/Boots/heavy-boot.rsi', 'equipped-FEET'),
    'magboots': ('Clothing/Shoes/Boots/magboots.rsi', 'equipped-FEET'),
    'glasses': ('Clothing/Eyes/glasses.rsi', 'equipped-EYES'),
    'glasseshud': ('Clothing/Eyes/glasseshud.rsi', 'equipped-EYES'),
    'glassesnight': ('Clothing/Eyes/glassesnight.rsi', 'equipped-EYES'),
    'medal': ('Clothing/Neck/Medals/medal.rsi', 'equipped-NECK'),
    'cloak': ('Clothing/Neck/Cloaks/cloak.rsi', 'equipped-NECK'),
}

# спрайты фракции — под CLA StarHorizon: публиковать можно только с разрешения руководства сервера
ALLOWED = ('CLA with hosting restrictions', 'CC-BY-SA-3.0', 'CC-BY-NC-SA-3.0', 'CC-BY-SA-4.0', 'CC-BY-3.0', 'CC0-1.0', 'MIT')


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    textures = os.path.join(sys.argv[1], 'Resources', 'Textures', ANCO)
    out = os.path.join('assets', 'img', 'idle')
    os.makedirs(out, exist_ok=True)
    worn = os.path.join(out, 'worn')
    os.makedirs(worn, exist_ok=True)
    for folder_ in (out, worn):  # прошлый набор целиком заменяется
        for old in os.listdir(folder_):
            if old.endswith('.png'):
                os.remove(os.path.join(folder_, old))
    credits = {}
    jobs = [(sprite, rsi, state) for sprite, (rsi, state) in SPRITES.items()]
    jobs += [(f'worn/{sprite}', rsi, state) for sprite, (rsi, state) in WORN.items()]
    for sprite, rsi, state in jobs:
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
        'Каждая картинка — первый кадр состояния RSI; `worn/` — слои одетого бойца (состояния equipped-* и inhand-*, вид спереди).',
        'Лицензии и авторы — из `meta.json` исходного RSI.',
        'Изменения: вырезан один кадр (обычно 32×32). Собрано скриптом `tools/idle-sprites.py`.',
        '',
    ]
    for (rsi, license_, copyright_), sprites in sorted(credits.items()):
        lines.append(f'- `_Horizon/_Fractions/AnCo/{rsi}` — {license_}. {copyright_} → {", ".join(sorted(sprites))}')
    lines.append('')
    with open(os.path.join(out, 'CREDITS.md'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines))
    print(f'{len(SPRITES)} спрайтов и {len(WORN)} слоёв бойца → {out}')


if __name__ == '__main__':
    main()

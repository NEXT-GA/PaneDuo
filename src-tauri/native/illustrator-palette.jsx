(function (palette) {
    var createdDocument = app.documents.length === 0;
    var doc = createdDocument ? app.documents.add(DocumentColorSpace.RGB) : app.activeDocument;
    var group = null;
    var added = [];

    function usedNames(collection) {
        var used = {};
        for (var i = 0; i < collection.length; i++) used['$' + collection[i].name.toLowerCase()] = true;
        return used;
    }

    function uniqueName(base, used) {
        var name = base;
        var index = 2;
        while (used['$' + name.toLowerCase()]) name = base + ' (' + index++ + ')';
        used['$' + name.toLowerCase()] = true;
        return name;
    }

    try {
        var groupName = uniqueName(palette.name, usedNames(doc.swatchGroups));
        var swatchNames = usedNames(doc.swatches);
        group = doc.swatchGroups.add();
        group.name = groupName;

        for (var i = 0; i < palette.colors.length; i++) {
            var hex = palette.colors[i];
            var rgb = new RGBColor();
            rgb.red = parseInt(hex.slice(1, 3), 16);
            rgb.green = parseInt(hex.slice(3, 5), 16);
            rgb.blue = parseInt(hex.slice(5, 7), 16);

            var swatch = doc.swatches.add();
            added.push(swatch);
            swatch.name = uniqueName(palette.prefix + '-' + (i + 1) + ' ' + hex, swatchNames);
            swatch.color = rgb;
            group.addSwatch(swatch);
        }
        return added.length + '\t' + groupName;
    } catch (error) {
        if (createdDocument) {
            doc.close(SaveOptions.DONOTSAVECHANGES);
        } else {
            if (group) { try { group.remove(); } catch (ignored) {} }
            for (var n = added.length - 1; n >= 0; n--) {
                try { added[n].remove(); } catch (ignored) {}
            }
        }
        throw error;
    }
})

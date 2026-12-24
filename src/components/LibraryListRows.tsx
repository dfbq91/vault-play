import React, { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../state/ThemeContext";
import {
  DARK_COLORS,
  LIGHT_COLORS,
  type ThemeMode,
  type VaultPlayColorTokens,
} from "../theme/tokens";
import type { Album, Artist, Folder, Genre } from "../types/domain";
import {
  formatArtistSummary,
  formatFolderSubtitle,
  pluralize,
} from "../utils/format";
import { ArtworkThumb } from "./ArtworkThumb";
import { MaterialSymbol } from "./MaterialSymbol";

export const ENTITY_ROW_HEIGHT = 68;
export const ENTITY_ROW_GAP = 8;

function buildListRowAssets(c: VaultPlayColorTokens) {
  return {
    rowRipple: { color: c.surfaceContainerLow },
    styles: StyleSheet.create({
      rowOuter: {
        marginBottom: ENTITY_ROW_GAP,
      },
      rowPressable: {
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        height: ENTITY_ROW_HEIGHT,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 12,
        backgroundColor: c.surfaceContainerLowest,
      },
      iconBadge: {
        width: 48,
        height: 48,
        borderRadius: 8,
        backgroundColor: c.surfaceContainer,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      },
      textCol: {
        flex: 1,
        minWidth: 0,
      },
      titleText: {
        fontFamily: "Commissioner_600SemiBold",
        fontSize: 16,
        lineHeight: 22,
        color: c.onSurface,
      },
      subtitleText: {
        fontFamily: "Commissioner_400Regular",
        fontSize: 14,
        lineHeight: 20,
        color: c.onSurfaceVariant,
        fontVariant: ["tabular-nums"],
      },
      monoSubtitle: {
        fontFamily: "RedHatMono_500Medium",
        fontSize: 12,
        lineHeight: 16,
        color: c.onSurfaceVariant,
        fontVariant: ["tabular-nums"],
      },
      albumCellLeft: {
        flex: 1,
        paddingRight: 6,
        marginBottom: 12,
      },
      albumCellRight: {
        flex: 1,
        paddingLeft: 6,
        marginBottom: 12,
      },
      albumCard: {
        padding: 8,
        borderRadius: 12,
        backgroundColor: c.surfaceContainerLowest,
        gap: 8,
      },
      albumMeta: {
        paddingHorizontal: 4,
        paddingBottom: 4,
        gap: 2,
      },
    }),
  };
}

const LIST_ROW_ASSETS: Record<ThemeMode, ReturnType<typeof buildListRowAssets>> = {
  light: buildListRowAssets(LIGHT_COLORS),
  dark: buildListRowAssets(DARK_COLORS),
};

export const AlbumGridCard = React.memo(function AlbumGridCard({
  album,
  index,
  artSize,
  onPress,
}: {
  album: Album;
  index: number;
  artSize: number;
  onPress: (albumId: string) => void;
}): React.JSX.Element {
  const { mode } = useTheme();
  const { styles, rowRipple } = LIST_ROW_ASSETS[mode];
  const handlePress = useCallback(() => {
    onPress(album.id);
  }, [onPress, album.id]);

  return (
    <View style={index % 2 === 0 ? styles.albumCellLeft : styles.albumCellRight}>
      <Pressable
        onPress={handlePress}
        android_ripple={rowRipple}
        accessibilityRole="button"
        accessibilityLabel={`Open album ${album.title} by ${album.artist}`}
        style={styles.albumCard}
      >
        <ArtworkThumb
          uri={album.artworkUri}
          size={artSize}
          fallbackIcon="album"
        />
        <View style={styles.albumMeta}>
          <Text numberOfLines={1} style={styles.titleText}>
            {album.title}
          </Text>
          <Text numberOfLines={1} style={styles.subtitleText}>
            {album.artist}
          </Text>
          <Text style={styles.monoSubtitle}>
            {pluralize(album.songCount, "song", "songs")}
          </Text>
        </View>
      </Pressable>
    </View>
  );
});

export const ArtistRow = React.memo(function ArtistRow({
  artist,
  onPress,
}: {
  artist: Artist;
  onPress: (artistId: string) => void;
}): React.JSX.Element {
  const { mode, colors } = useTheme();
  const { styles, rowRipple } = LIST_ROW_ASSETS[mode];
  const handlePress = useCallback(() => {
    onPress(artist.id);
  }, [onPress, artist.id]);

  return (
    <View style={styles.rowOuter}>
      <Pressable
        onPress={handlePress}
        android_ripple={rowRipple}
        accessibilityRole="button"
        accessibilityLabel={`Open artist ${artist.name}`}
        style={styles.rowPressable}
      >
        <ArtworkThumb
          uri={artist.artworkUri}
          size={48}
          shape="circle"
          fallbackIcon="person"
        />
        <View style={styles.textCol}>
          <Text numberOfLines={1} style={styles.titleText}>
            {artist.name}
          </Text>
          <Text numberOfLines={1} style={styles.subtitleText}>
            {formatArtistSummary(artist.albumCount, artist.songCount)}
          </Text>
        </View>
        <MaterialSymbol
          name="chevron_right"
          size={22}
          color={colors.onSurfaceVariant}
        />
      </Pressable>
    </View>
  );
});

export const GenreRow = React.memo(function GenreRow({
  genre,
  onPress,
}: {
  genre: Genre;
  onPress: (genreId: string) => void;
}): React.JSX.Element {
  const { mode, colors } = useTheme();
  const { styles, rowRipple } = LIST_ROW_ASSETS[mode];
  const handlePress = useCallback(() => {
    onPress(genre.id);
  }, [onPress, genre.id]);

  return (
    <View style={styles.rowOuter}>
      <Pressable
        onPress={handlePress}
        android_ripple={rowRipple}
        accessibilityRole="button"
        accessibilityLabel={`Open genre ${genre.name}`}
        style={styles.rowPressable}
      >
        <View style={styles.iconBadge}>
          <MaterialSymbol
            name="music_note"
            size={24}
            color={colors.primary}
          />
        </View>
        <View style={styles.textCol}>
          <Text numberOfLines={1} style={styles.titleText}>
            {genre.name}
          </Text>
          <Text style={styles.subtitleText}>
            {pluralize(genre.songCount, "song", "songs")}
          </Text>
        </View>
        <MaterialSymbol
          name="chevron_right"
          size={22}
          color={colors.onSurfaceVariant}
        />
      </Pressable>
    </View>
  );
});

export const FolderRow = React.memo(function FolderRow({
  folder,
  onPress,
}: {
  folder: Folder;
  onPress: (folderId: string) => void;
}): React.JSX.Element {
  const { mode, colors } = useTheme();
  const { styles, rowRipple } = LIST_ROW_ASSETS[mode];
  const handlePress = useCallback(() => {
    onPress(folder.id);
  }, [onPress, folder.id]);

  return (
    <View style={styles.rowOuter}>
      <Pressable
        onPress={handlePress}
        android_ripple={rowRipple}
        accessibilityRole="button"
        accessibilityLabel={`Open folder ${folder.name}`}
        style={styles.rowPressable}
      >
        <View style={styles.iconBadge}>
          <MaterialSymbol
            name="folder"
            size={24}
            color={colors.primary}
            filled
          />
        </View>
        <View style={styles.textCol}>
          <Text numberOfLines={1} style={styles.titleText}>
            {folder.name}
          </Text>
          <Text numberOfLines={1} style={styles.monoSubtitle}>
            {formatFolderSubtitle(folder.songCount, folder.displayPath)}
          </Text>
        </View>
        <MaterialSymbol
          name="chevron_right"
          size={22}
          color={colors.onSurfaceVariant}
        />
      </Pressable>
    </View>
  );
});

export const SearchAlbumRow = React.memo(function SearchAlbumRow({
  album,
  onPress,
}: {
  album: Album;
  onPress: (albumId: string) => void;
}): React.JSX.Element {
  const { mode, colors } = useTheme();
  const { styles, rowRipple } = LIST_ROW_ASSETS[mode];
  const handlePress = useCallback(() => {
    onPress(album.id);
  }, [onPress, album.id]);

  return (
    <View style={styles.rowOuter}>
      <Pressable
        onPress={handlePress}
        android_ripple={rowRipple}
        accessibilityRole="button"
        accessibilityLabel={`Open album ${album.title}`}
        style={styles.rowPressable}
      >
        <ArtworkThumb
          uri={album.artworkUri}
          size={48}
          fallbackIcon="album"
        />
        <View style={styles.textCol}>
          <Text numberOfLines={1} style={styles.titleText}>
            {album.title}
          </Text>
          <Text numberOfLines={1} style={styles.subtitleText}>
            {album.artist} · {pluralize(album.songCount, "song", "songs")}
          </Text>
        </View>
        <MaterialSymbol
          name="chevron_right"
          size={22}
          color={colors.onSurfaceVariant}
        />
      </Pressable>
    </View>
  );
});

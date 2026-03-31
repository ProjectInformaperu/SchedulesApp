import axios from 'axios';

export interface RouteGeometry {
  latitude: number;
  longitude: number;
}

export class RoutingService {
  // Servidor público OSRM (React Native no tiene restricciones CORS)
  private static OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1/foot';

  /**
   * Obtiene la geometría de la ruta que une varios puntos siguiendo las calles.
   * @param waypoints Lista de {lat, lng}
   */
  static async getRouteGeometry(waypoints: { lat: number, lng: number }[]): Promise<RouteGeometry[]> {
    if (waypoints.length < 2) return [];

    try {
      const coordsString = waypoints.map(w => `${w.lng},${w.lat}`).join(';');
      const url = `${this.OSRM_BASE_URL}/${coordsString}?overview=full&geometries=geojson`;
      
      const response = await axios.get(url, { timeout: 8000 }); // 8s timeout
      
      if (response.data && response.data.routes && response.data.routes.length > 0) {
        // OSRM GeoJSON devuelve [lng, lat], react-native-maps Polyline espera {latitude, longitude}
        return response.data.routes[0].geometry.coordinates.map((coord: [number, number]) => ({
          latitude: coord[1],
          longitude: coord[0]
        }));
      }
      
      // Fallback a líneas rectas si no hay rutas
      return waypoints.map(w => ({ latitude: w.lat, longitude: w.lng }));
    } catch (error) {
      console.warn('Error fetching routing from OSRM, usando línea recta:', error);
      // Fallback a líneas rectas
      return waypoints.map(w => ({ latitude: w.lat, longitude: w.lng }));
    }
  }
}
